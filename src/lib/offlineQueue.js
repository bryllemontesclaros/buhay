import { createAccountFeedback } from './appFeedback'
import { auth } from './firebase'
import { fsAddTransaction } from './firestore'
import {
  enqueueQueueEntry, getQueueEntries, syncQueueEntries, isQueueStorageTrusted,
  setQueueStorageTrust, getQueueGeneration, setQueueGeneration, getQueueHold,
  setQueueHold, countPendingQueueEntries, purgeUserQueue,
} from './offlineQueueCore'

const QUEUE_LOCK = 'buhay-offline-mutations'
const DESTRUCTIVE_HOLD = 'destructive-incomplete'
const processingQueues = new Map()
const lifecycleUsers = new Set()

function currentUserIs(uid) {
  return Boolean(uid && auth.currentUser?.uid === uid)
}

function requireCurrentUser(uid) {
  if (!currentUserIs(uid)) throw new Error('The signed-in account changed. Return to the correct account and try again.')
}

function isOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

function queueChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('buhay:offline-queue-changed'))
}

function changeGeneration(uid) {
  setQueueGeneration(localStorage, uid, createOfflineTransactionId())
}

export function getOfflineQueue(uid = auth.currentUser?.uid) {
  if (!currentUserIs(uid)) return []
  try {
    return getQueueEntries(localStorage, uid)
  } catch {
    return []
  }
}

export function getOfflineDeviceStatus(uid) {
  if (!currentUserIs(uid)) return { trusted: false, count: 0, unknown: false, held: false }
  try {
    return {
      trusted: isQueueStorageTrusted(localStorage, uid),
      held: Boolean(getQueueHold(localStorage, uid)),
      busy: lifecycleUsers.has(uid) || processingQueues.has(uid),
      ...countPendingQueueEntries(localStorage, uid),
    }
  } catch {
    return { trusted: false, count: 0, unknown: true, held: false }
  }
}

export function createOfflineTransactionId() {
  return `tx_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
}

async function withQueueLock(fn) {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : null
  if (!locks?.request) return fn(false)
  let started = false
  try {
    return await locks.request(QUEUE_LOCK, () => {
      started = true
      return fn(true)
    })
  } catch (error) {
    if (started) throw error
    // Legacy queues can still sync, but new sensitive offline persistence is
    // disabled when the browser cannot establish cross-tab coordination.
    return fn(false)
  }
}

export async function enqueueOfflineTransaction(uid, col, data, transactionId = createOfflineTransactionId()) {
  const { confirmApp, notifyApp } = createAccountFeedback(uid)
  requireCurrentUser(uid)
  if (lifecycleUsers.has(uid)) throw new Error('Account cleanup is in progress. Your entry has not been saved.')
  if (getQueueHold(localStorage, uid)) throw new Error('Offline saving is paused after an incomplete cleanup. Review Offline device privacy in Settings.')
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    throw new Error('This browser cannot safely coordinate offline saving. Your entry is still in this form; retry online.')
  }
  const generation = getQueueGeneration(localStorage, uid)
  let consent = false
  if (!isQueueStorageTrusted(localStorage, uid)) {
    consent = await confirmApp({
      title: 'Save offline on this trusted device?',
      message: 'Buhay can keep this and future unsynced transactions (including amounts and descriptions) in this browser until they sync. They are not encrypted by Buhay, and anyone with access to this browser may be able to read them. Do not enable this on a shared or public device. If you cancel, your entry stays in the form so you can retry online.',
      confirmLabel: 'Trust this device and save',
      cancelLabel: 'Keep entry unsaved',
      tone: 'warning',
    })
    if (!consent) throw new Error('Your entry was not stored offline. Retry when connected, or choose to save on a trusted device.')
  }

  return withQueueLock(async locked => {
    requireCurrentUser(uid)
    if (!locked) throw new Error('Could not establish safe offline coordination in this browser. Retry online.')
    if (lifecycleUsers.has(uid) || getQueueHold(localStorage, uid) || getQueueGeneration(localStorage, uid) !== generation) {
      throw new Error('The device or account state changed before this entry could be saved. Review it and try again.')
    }
    if (!isQueueStorageTrusted(localStorage, uid)) {
      if (!consent) throw new Error('Offline saving was disabled on this device. Your entry has not been saved.')
      setQueueStorageTrust(localStorage, uid, true)
    }
    const item = {
      id: `offline_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      transactionId, uid, col, data, queuedAt: Date.now(),
    }
    let result
    try {
      result = enqueueQueueEntry(localStorage, item)
    } catch {
      result = false
    }
    if (!result) {
      throw new Error('Your browser could not store this transaction locally. Your entry is still in the form; retry online.')
    }
    if (result !== true) {
      notifyApp({
        title: 'Saved on this device',
        message: 'Your transaction will sync when online. Until then, it remains in this browser.',
        tone: 'info',
      })
    }
    queueChanged()
    return result
  })
}

export async function processOfflineQueue(uid, accounts = []) {
  if (!currentUserIs(uid) || !isOnline() || lifecycleUsers.has(uid)) return
  if (processingQueues.has(uid)) return processingQueues.get(uid)
  const feedback = createAccountFeedback(uid)
  const processing = Promise.resolve().then(() => withQueueLock(() => processQueueForUser(uid, accounts, { feedback })))
  processingQueues.set(uid, processing)
  queueChanged()
  try {
    return await processing
  } finally {
    if (processingQueues.get(uid) === processing) processingQueues.delete(uid)
    queueChanged()
  }
}

async function processQueueForUser(uid, accounts, { forLogout = false, feedback = createAccountFeedback(uid) } = {}) {
  const { notifyApp } = feedback
  let syncedCount
  try {
    const shouldSync = () => currentUserIs(uid) && isOnline()
      && (forLogout || !lifecycleUsers.has(uid)) && !getQueueHold(localStorage, uid)
    if (!shouldSync()) return
    syncedCount = await syncQueueEntries(localStorage, uid, accounts, fsAddTransaction, {
      shouldSync,
      onSyncError: () => console.warn('An offline transaction could not sync; it remains queued.'),
      onStorageError: () => console.warn('Offline queue storage could not be updated; pending items will be retried.'),
    })
  } catch {
    console.warn('Could not read the offline transaction queue.')
    return
  }
  queueChanged()
  if (syncedCount > 0 && currentUserIs(uid)) {
    notifyApp({
      title: 'Offline transactions synchronized',
      message: `Synced ${syncedCount} offline transaction(s) to Buhay.`,
      tone: 'success',
    })
  }
}

// Explicit sign-out is a privacy boundary. Keep pending records unless their
// writes are confirmed or the signed-in user explicitly chooses to discard them.
export async function withOfflineQueueLogout(uid, accounts = [], signOutAction) {
  const { confirmApp, notifyApp } = createAccountFeedback(uid)
  if (!currentUserIs(uid) || lifecycleUsers.has(uid)) return false
  lifecycleUsers.add(uid)
  try {
    return await withQueueLock(async locked => {
      if (!locked) await processingQueues.get(uid)
      requireCurrentUser(uid)

      let cleanupError = false
      try {
        // A prior failed destructive action may have removed cloud data. Never
        // automatically replay its retained queue even during sign-out.
        const held = Boolean(getQueueHold(localStorage, uid))
        if (!held) await processQueueForUser(uid, accounts, { forLogout: true, feedback: { notifyApp } })
        const { count, unknown } = countPendingQueueEntries(localStorage, uid)
        if (count || unknown) {
          const discard = await confirmApp({
            title: 'Offline records may be unsynced',
            message: `${count ? count + ' pending record(s) remain in this browser. ' : ''}${held ? 'Sync is paused after an incomplete account cleanup. ' : ''}${unknown ? 'Some older local data has unknown ownership; it will not be removed. ' : ''}Logging out now discards this account’s remaining identifiable local records, including entries that may never have reached Buhay. Cancel to keep them.${locked ? '' : ' A write already running in another tab may still finish.'}`,
            confirmLabel: 'Discard my pending records and log out',
            cancelLabel: 'Cancel logout',
            tone: 'danger',
          })
          if (!discard) return false
        }
        requireCurrentUser(uid)
        changeGeneration(uid)
        purgeUserQueue(localStorage, uid)
      } catch (error) {
        if (!currentUserIs(uid)) throw error
        cleanupError = true
      }
      if (cleanupError) {
        // Do not trap someone in a signed-in session if browser storage is
        // unreadable. Logging out despite incomplete cleanup is explicit.
        const proceed = await confirmApp({
          title: 'Local cleanup could not finish',
          message: 'Buhay could not safely check or clear all offline records in this browser. You may log out now, but remaining local records may still be readable on this device. Cancel to keep the session and try again.',
          confirmLabel: 'Log out despite incomplete cleanup',
          cancelLabel: 'Cancel logout',
          tone: 'danger',
        })
        if (!proceed) return false
      }
      requireCurrentUser(uid)
      await signOutAction()
      return true
    })
  } catch {
    notifyApp({ title: 'Could not log out', message: 'The account may have changed or the sign-out request failed. Please try again.', tone: 'error' })
    return false
  } finally {
    lifecycleUsers.delete(uid)
    queueChanged()
  }
}

// Reset/delete must wait for queue synchronization, then hold the shared lock
// throughout the confirmed cloud action and scoped purge. A failed operation
// retains pending entries and pauses their replay until the user reviews them.
export async function withOfflineQueueDestructiveAction(uid, action, { afterPurge } = {}) {
  requireCurrentUser(uid)
  if (lifecycleUsers.has(uid)) throw new Error('An offline queue operation is already in progress.')
  lifecycleUsers.add(uid)
  try {
    return await withQueueLock(async locked => {
      requireCurrentUser(uid)
      // Mark before checking for pending writes. In browsers without Web
      // Locks this stops any new fallback replay before checking the queue;
      // already-running writes still have an outstanding queue entry.
      const previousHold = getQueueHold(localStorage, uid)
      changeGeneration(uid)
      setQueueHold(localStorage, uid, DESTRUCTIVE_HOLD)
      let started = false
      try {
        if (!locked) await processingQueues.get(uid)
        requireCurrentUser(uid)
        const status = countPendingQueueEntries(localStorage, uid)
        if (status.unknown) throw new Error('Older offline data could not be safely identified. No account cleanup was started.')
        if (!locked && status.count) {
          throw new Error('This browser cannot wait for offline writes in other tabs. Sync the pending records before resetting or deleting this account.')
        }
        started = true
        const result = await action()
        requireCurrentUser(uid)
        purgeUserQueue(localStorage, uid)
        if (afterPurge) await afterPurge()
        return result
      } catch (error) {
        // If the cloud action never started, restore the prior pause state.
        // If it did, keep the hold until the user intentionally resumes.
        setQueueHold(localStorage, uid, started ? DESTRUCTIVE_HOLD : previousHold)
        throw error
      } finally {
        changeGeneration(uid)
      }
    })
  } finally {
    lifecycleUsers.delete(uid)
    queueChanged()
  }
}

// Browser-local coordination: backups may not race pending local writes.
// Other devices are not covered; avoid concurrent editing during restore.
function offlineBackupError(code, message) {
  return Object.assign(new Error(message), { code: 'offline/backup-' + code })
}
function requireBackupUser(uid) {
  if (!currentUserIs(uid)) throw offlineBackupError('account', 'The signed-in account changed. Review the current account before retrying the backup.')
}
function requireBackupOnline() {
  if (!isOnline()) throw offlineBackupError('connection', 'Reconnect before creating or restoring a backup.')
}

export async function withOfflineQueueBackupAction(uid, action) {
  requireBackupUser(uid)
  requireBackupOnline()
  if (lifecycleUsers.has(uid)) throw offlineBackupError('busy', 'Another account operation is in progress. Try again when it finishes.')
  lifecycleUsers.add(uid)
  queueChanged()
  try {
    return await withQueueLock(async locked => {
      requireBackupUser(uid)
      if (!locked) throw offlineBackupError('lock', 'This browser cannot safely coordinate backups with other tabs. Use a browser that supports Web Locks.')
      requireBackupOnline()
      let status, held
      try {
        status = countPendingQueueEntries(localStorage, uid)
        held = getQueueHold(localStorage, uid)
      } catch {
        throw offlineBackupError('storage', 'Buhay could not read offline device records. No backup operation was started. Review browser storage before trying again.')
      }
      if (status.unknown) throw offlineBackupError('unknown', 'Some older offline records could not be safely identified. Review Offline device privacy before creating or restoring a backup. No records were changed.')
      if (held) throw offlineBackupError('held', 'Offline synchronization is paused. Review Offline device privacy and resolve the previous cleanup before creating or restoring a backup. No records were changed.')
      if (status.count) throw offlineBackupError('pending', 'Review Offline device privacy and synchronize any pending records before creating or restoring a backup. No records were changed.')
      try { changeGeneration(uid) }
      catch { throw offlineBackupError('storage', 'Buhay could not coordinate local device records. No backup operation was started. Review browser storage before trying again.') }
      let succeeded = false
      try {
        const result = await action()
        requireBackupUser(uid)
        succeeded = true
        return result
      } finally {
        try { changeGeneration(uid) }
        catch {
          // Never mask the original action error. If the action succeeded but
          // local coordination failed, report uncertainty, not a safe retry.
          if (succeeded) throw offlineBackupError('storage-after-action', 'The backup operation finished, but local device coordination could not be verified. Review your current records before retrying.')
          console.warn('Backup coordination could not be finalized.')
        }
      }
    })
  } finally {
    lifecycleUsers.delete(uid)
    queueChanged()
  }
}

export async function revokeOfflineDeviceTrust(uid) {
  requireCurrentUser(uid)
  return withQueueLock(() => {
    requireCurrentUser(uid)
    if (lifecycleUsers.has(uid)) return false
    changeGeneration(uid)
    setQueueStorageTrust(localStorage, uid, false)
    queueChanged()
    return true
  })
}

export async function resumeOfflineSync(uid, accounts = []) {
  const { confirmApp } = createAccountFeedback(uid)
  requireCurrentUser(uid)
  if (lifecycleUsers.has(uid)) return false
  const confirmed = await confirmApp({
    title: 'Resume retained offline records?',
    message: 'A previous reset or deletion did not finish. Syncing these records may recreate transactions that you attempted to remove. Resume only if you want to keep and synchronize the pending records.',
    confirmLabel: 'Resume offline sync',
    cancelLabel: 'Keep paused',
    tone: 'warning',
  })
  if (!confirmed) return false
  await withQueueLock(() => {
    requireCurrentUser(uid)
    if (lifecycleUsers.has(uid)) throw new Error('Account cleanup is in progress.')
    changeGeneration(uid)
    setQueueHold(localStorage, uid, '')
  })
  queueChanged()
  await processOfflineQueue(uid, accounts)
  return true
}

export { forgetOfflineDeviceTrustOnSessionChange } from './offlineSessionPrivacy'
