import { auth, db } from '../firebase'
import {
  deleteDoc, updateDoc, setDoc, deleteField,
  doc, onSnapshot, getDocFromServer, getDocs, getDocsFromServer, writeBatch, increment
} from 'firebase/firestore'
import { userCol, chunkList, purgeOwnerReceiptStorage } from './core'
import { BACKUP_COLLECTION_KEYS, prepareBackupRestore, planBackupRestore } from '../backup'
import { sanitizeReceiptReferences } from '../receiptPaths'
import { finalizeAccountDeletion } from '../accountDeletion'

export async function fsSetProfile(uid, profile) {
  return await setDoc(doc(db, 'users', uid, 'profile', 'main'), profile, { merge: true })
}


export async function fsTrackImportUsage(uid, monthKey, amount = 1) {
  const profileRef = doc(db, 'users', uid, 'profile', 'main')
  try {
    await updateDoc(profileRef, {
      [`importUsage.${monthKey}`]: increment(amount),
    })
  } catch {
    await setDoc(profileRef, {
      importUsage: {
        [monthKey]: amount,
      },
    }, { merge: true })
  }
}


export async function fsCompleteOnboarding(uid, payload = {}) {
  const now = Date.now()
  const batch = writeBatch(db)
  let createdAtOffset = 0

  const profile = payload.profile && typeof payload.profile === 'object' ? payload.profile : {}
  batch.set(doc(db, 'users', uid, 'profile', 'main'), {
    ...profile,
    onboardedAt: profile.onboardedAt || now,
  }, { merge: true })

  function seedCollection(col, rows = []) {
    rows.forEach(row => {
      const providedId = typeof row?._id === 'string' && row._id.trim() ? row._id.trim() : ''
      const targetRef = providedId ? doc(db, 'users', uid, col, providedId) : doc(userCol(uid, col))
      const payload = { ...row }
      delete payload._id
      delete payload.id
      batch.set(targetRef, {
        ...payload,
        createdAt: row?.createdAt || now + createdAtOffset,
      })
      createdAtOffset += 1
    })
  }

  seedCollection('income', Array.isArray(payload.income) ? payload.income : [])
  seedCollection('expenses', Array.isArray(payload.expenses) ? payload.expenses : [])
  seedCollection('accounts', Array.isArray(payload.accounts) ? payload.accounts : [])
  seedCollection('debts', Array.isArray(payload.debts) ? payload.debts : [])
  seedCollection('bills', Array.isArray(payload.bills) ? payload.bills : [])

  await batch.commit()
}


export function listenProfile(uid, callback, onError) {
  return onSnapshot(doc(db, 'users', uid, 'profile', 'main'), snap => {
    callback(snap.exists() ? snap.data() : {})
  }, error => {
    onError?.(error)
  })
}

function requireBackupAccount(uid) {
  if (!uid || auth.currentUser?.uid !== uid) throw new Error('Sign in to this account before continuing.')
}

/** Read authoritative, account-scoped records rather than possibly unhydrated UI state. */
export async function fsReadBackupSnapshot(uid) {
  requireBackupAccount(uid)
  const [collections, profile] = await Promise.all([
    Promise.all(BACKUP_COLLECTION_KEYS.map(async col => {
      const snapshot = await getDocsFromServer(userCol(uid, col))
      return [col, snapshot.docs.map(item => {
        const row = { ...item.data(), _id: item.id }
        return col === 'receipts' ? sanitizeReceiptReferences(row, uid) : row
      })]
    })),
    getDocFromServer(doc(db, 'users', uid, 'profile', 'main')),
  ])
  requireBackupAccount(uid)
  if (!profile.exists()) throw new Error('The account profile is unavailable. Refresh before exporting.')
  return { data: Object.fromEntries(collections), profile: profile.data() }
}

function applyRestoreOperation(batch, uid, operation, rollback = false) {
  const target = doc(db, 'users', uid, operation.col, operation.id)
  const data = rollback ? operation.before : operation.after
  if (operation.col === 'profile') {
    // Replace only portable fields, never write identity, billing, usage or
    // other unrelated profile fields (even if they changed after our read).
    const patch = Object.fromEntries(operation.profileKeys.map(key => [
      key, Object.prototype.hasOwnProperty.call(data || {}, key) ? data[key] : deleteField(),
    ]))
    batch.set(target, patch, { mergeFields: operation.profileKeys })
  } else if (data === null) {
    batch.delete(target)
  } else {
    batch.set(target, data)
  }
}

async function fsDeleteCollection(uid, col, { preserveId = '' } = {}) {
  requireBackupAccount(uid)
  const targetCollection = userCol(uid, col)
  const existing = await getDocsFromServer(targetCollection)
  for (const snapshots of chunkList(existing.docs.filter(snapshot => snapshot.id !== preserveId))) {
    requireBackupAccount(uid)
    const batch = writeBatch(db)
    snapshots.forEach(snapshot => batch.delete(snapshot.ref))
    await batch.commit()
  }
  requireBackupAccount(uid)
  if ((await getDocsFromServer(targetCollection)).docs.some(snapshot => snapshot.id !== preserveId)) {
    const error = new Error('Financial record cleanup could not be verified. Close other Buhay sessions and retry.')
    error.code = 'cleanup/records-incomplete'
    throw error
  }
}


export async function fsRestoreBackup(uid, backup = {}, mode = 'merge') {
  requireBackupAccount(uid)
  if (mode !== 'merge' && mode !== 'replace') throw new Error('Invalid backup restore mode.')

  // Validate the complete payload and allocate any legacy row IDs before
  // reading or writing. Only present collections participate in this restore.
  const prepared = prepareBackupRestore(backup, col => doc(userCol(uid, col)).id, { uid })
  const collections = BACKUP_COLLECTION_KEYS.filter(col => Object.prototype.hasOwnProperty.call(prepared, col))
  const hasProfile = Object.keys(prepared.profile || {}).length > 0
  const original = Object.fromEntries(await Promise.all(collections.map(async col => {
    const snapshot = await getDocsFromServer(userCol(uid, col))
    return [col, snapshot.docs.map(item => ({ id: item.id, data: item.data() }))]
  })))
  if (hasProfile) {
    const snapshot = await getDocFromServer(doc(db, 'users', uid, 'profile', 'main'))
    if (!snapshot.exists()) throw new Error('The account profile is unavailable. Refresh before restoring.')
    original.profile = snapshot.data()
  }
  requireBackupAccount(uid)

  const operations = planBackupRestore(prepared, original, mode)
  const committed = []
  try {
    for (const entries of chunkList(operations)) {
      requireBackupAccount(uid)
      const batch = writeBatch(db)
      entries.forEach(operation => applyRestoreOperation(batch, uid, operation))
      await batch.commit()
      committed.push(entries)
    }
  } catch (error) {
    // Roll back only acknowledged batches and only the documents we touched.
    // Do not clear unrelated/new collections or delete binary receipt assets.
    let rollbackIncomplete = false
    for (const entries of committed.reverse()) {
      try {
        requireBackupAccount(uid)
        const batch = writeBatch(db)
        entries.forEach(operation => applyRestoreOperation(batch, uid, operation, true))
        await batch.commit()
      } catch {
        rollbackIncomplete = true
      }
    }
    if (rollbackIncomplete) {
      const restoreError = new Error('Backup restore failed, and rollback was incomplete.')
      restoreError.code = 'backup/rollback-incomplete'
      throw restoreError
    }
    throw error
  }

  // JSON backups only include receipt metadata. Storage files cannot be
  // reconstructed from JSON, so restoration must not delete binary assets.
}


async function verifyAndPurgeReceipts(uid) {
  requireBackupAccount(uid)
  try {
    await purgeOwnerReceiptStorage(uid)
  } catch {
    const error = new Error('Receipt cleanup could not be verified. No login was deleted; reconnect and retry.')
    error.code = 'cleanup/receipts-incomplete'
    throw error
  }
}

export async function fsResetFinancialData(uid) {
  requireBackupAccount(uid)
  // Purge even orphaned receipt objects which no longer have metadata.
  await verifyAndPurgeReceipts(uid)
  for (const col of BACKUP_COLLECTION_KEYS) await fsDeleteCollection(uid, col)

  requireBackupAccount(uid)
  const profileRef = doc(db, 'users', uid, 'profile', 'main')
  const profile = await getDocFromServer(profileRef)
  if (profile.exists()) {
    await updateDoc(profileRef, {
      dailyBalanceOverrides: deleteField(),
      monthStartBalances: deleteField(),
    })
  }
  await verifyAndPurgeReceipts(uid)
  requireBackupAccount(uid)
}


export async function fsDeleteAccountData(uid) {
  requireBackupAccount(uid)
  // Persist a recovery marker while the confirmed cleanup is in progress.
  // Do not delete profile/main here: a route guard still needs it until the
  // local queue is purged and the Auth removal is about to be attempted.
  await setDoc(doc(db, 'users', uid, 'profile', 'main'), { deletionPending: true }, { merge: true })
  await verifyAndPurgeReceipts(uid)
  // The client can verify every known application collection, including
  // feedback and the owner document. Unknown legacy subcollections require
  // administrative recursive deletion; clients cannot enumerate them.
  for (const col of [...BACKUP_COLLECTION_KEYS, 'feedback']) {
    await fsDeleteCollection(uid, col)
  }
  await fsDeleteCollection(uid, 'profile', { preserveId: 'main' })
  requireBackupAccount(uid)
  const ownerRef = doc(db, 'users', uid)
  await deleteDoc(ownerRef)
  if ((await getDocFromServer(ownerRef)).exists()) {
    const error = new Error('Account record cleanup could not be verified. Close other Buhay sessions and retry.')
    error.code = 'cleanup/records-incomplete'
    throw error
  }
  // Check once more after Firestore deletion, before the caller removes Auth.
  await verifyAndPurgeReceipts(uid)
  requireBackupAccount(uid)
}

export async function fsFinalizeAccountDeletion(uid, deleteAuth) {
  const profileRef = doc(db, 'users', uid, 'profile', 'main')
  return finalizeAccountDeletion(uid, {
    currentUid: () => auth.currentUser?.uid,
    deleteProfile: () => deleteDoc(profileRef),
    deleteAuth,
    restoreRecoveryProfile: () => setDoc(profileRef, {
      deletionPending: true,
      onboardedAt: Date.now(),
    }),
  })
}
