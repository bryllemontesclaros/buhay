// Keep each mutation in its own storage entry. Synchronizing one transaction
// must never overwrite a queue snapshot captured before an async network call.
export const LEGACY_QUEUE_KEY = 'buhay_offline_mutation_queue'
const ENTRY_PREFIX = `${LEGACY_QUEUE_KEY}:item:`
const TRUST_PREFIX = 'buhay_offline_trusted:'
const GENERATION_PREFIX = 'buhay_offline_generation:'
const HOLD_PREFIX = 'buhay_offline_hold:'

const userKey = (prefix, uid) => prefix + encodeURIComponent(uid)
export const isQueueStorageTrusted = (storage, uid) => storage.getItem(userKey(TRUST_PREFIX, uid)) === 'true'
export function setQueueStorageTrust(storage, uid, trusted) {
  if (trusted) storage.setItem(userKey(TRUST_PREFIX, uid), 'true')
  else storage.removeItem(userKey(TRUST_PREFIX, uid))
}
export const getQueueGeneration = (storage, uid) => storage.getItem(userKey(GENERATION_PREFIX, uid)) || ''
export function setQueueGeneration(storage, uid, generation) {
  storage.setItem(userKey(GENERATION_PREFIX, uid), generation)
}
export const getQueueHold = (storage, uid) => storage.getItem(userKey(HOLD_PREFIX, uid)) || ''
export function setQueueHold(storage, uid, hold) {
  if (hold) storage.setItem(userKey(HOLD_PREFIX, uid), hold)
  else storage.removeItem(userKey(HOLD_PREFIX, uid))
}

function storageKeys(storage) {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(Boolean)
}
function identityFromEntryKey(key) {
  if (!key.startsWith(ENTRY_PREFIX)) return null
  try {
    const value = JSON.parse(decodeURIComponent(key.slice(ENTRY_PREFIX.length)))
    return Array.isArray(value) && value.length === 2 ? value : null
  } catch {
    return null
  }
}

function transactionIdentity(item) {
  const transactionId = item?.transactionId || item?.id
  return item?.uid && transactionId ? JSON.stringify([item.uid, transactionId]) : null
}

function entryKey(item) {
  const identity = transactionIdentity(item)
  return identity ? ENTRY_PREFIX + encodeURIComponent(identity) : null
}

function readLegacyQueue(storage) {
  const raw = storage.getItem(LEGACY_QUEUE_KEY)
  try {
    const parsed = raw ? JSON.parse(raw) : []
    return { raw, items: Array.isArray(parsed) ? parsed : [], valid: Array.isArray(parsed) }
  } catch {
    return { raw, items: [], valid: false }
  }
}

export function getQueueEntries(storage, uid) {
  const entries = new Map()
  for (const item of readLegacyQueue(storage).items) {
    if (uid !== undefined && item?.uid !== uid) continue
    const identity = transactionIdentity(item)
    if (identity) entries.set(identity, item)
  }
  for (const key of storageKeys(storage)) {
    if (!key.startsWith(ENTRY_PREFIX)) continue
    const identityParts = identityFromEntryKey(key)
    if (uid !== undefined && identityParts?.[0] !== uid) continue
    try {
      const item = JSON.parse(storage.getItem(key))
      const identity = transactionIdentity(item)
      if (identity && entryKey(item) === key) entries.set(identity, item)
    } catch {
      // Leave unreadable storage untouched rather than discarding mutations.
    }
  }
  return [...entries.values()].sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0))
}

export function enqueueQueueEntry(storage, item) {
  const key = entryKey(item)
  if (!key) return false
  if (storage.getItem(key) !== null) return true
  const identity = transactionIdentity(item)
  if (readLegacyQueue(storage).items.some(existing => transactionIdentity(existing) === identity)) return true
  storage.setItem(key, JSON.stringify(item))
  return item
}

// Move old array-format records without dropping a partially migrated queue.
// Only remove the old key once every record has an independent key and the
// original snapshot is unchanged.
export function migrateLegacyQueue(storage, uid) {
  const { raw, items, valid } = readLegacyQueue(storage)
  if (!valid || !raw || !items.length) return
  let complete = true
  const remaining = []
  for (const item of items) {
    if (uid !== undefined && item?.uid !== uid) {
      remaining.push(item)
      continue
    }
    const key = entryKey(item)
    if (!key) {
      complete = false
      continue
    }
    try {
      if (storage.getItem(key) === null) storage.setItem(key, JSON.stringify(item))
    } catch {
      complete = false
    }
  }
  if (complete && storage.getItem(LEGACY_QUEUE_KEY) === raw) {
    if (remaining.length) storage.setItem(LEGACY_QUEUE_KEY, JSON.stringify(remaining))
    else storage.removeItem(LEGACY_QUEUE_KEY)
  }
}

// Count all identifiable records belonging to this UID, including entries
// whose value is malformed. Never remove an unreadable legacy queue because
// its ownership cannot be safely established.
export function countPendingQueueEntries(storage, uid) {
  const legacy = readLegacyQueue(storage)
  const identities = new Set()
  let malformedCount = 0
  for (const item of legacy.items.filter(row => row?.uid === uid)) {
    const identity = transactionIdentity(item)
    if (identity) identities.add(identity)
    else malformedCount++
  }
  for (const key of storageKeys(storage)) {
    const identity = identityFromEntryKey(key)
    if (identity?.[0] === uid) identities.add(JSON.stringify(identity))
  }
  return { count: identities.size + malformedCount, unknown: !legacy.valid || legacy.items.some(row => !row?.uid) }
}

export function purgeUserQueue(storage, uid) {
  const { raw, items, valid } = readLegacyQueue(storage)
  const remaining = items.filter(row => row?.uid !== uid)
  if (valid && raw && remaining.length !== items.length) {
    if (remaining.length) storage.setItem(LEGACY_QUEUE_KEY, JSON.stringify(remaining))
    else storage.removeItem(LEGACY_QUEUE_KEY)
  }
  for (const key of storageKeys(storage)) {
    if (identityFromEntryKey(key)?.[0] === uid) storage.removeItem(key)
  }
  setQueueStorageTrust(storage, uid, false)
  setQueueHold(storage, uid, '')
  if (countPendingQueueEntries(storage, uid).count) throw new Error('Could not clear all offline records for this account.')
}

function removeSyncedEntry(storage, item) {
  const identity = transactionIdentity(item)
  const key = entryKey(item)
  if (!identity || !key) return
  // Read the current legacy array, not the pre-sync snapshot. Normally it was
  // already migrated; this handles partial migration (e.g. storage quota).
  const { raw, items } = readLegacyQueue(storage)
  const remaining = items.filter(existing => transactionIdentity(existing) !== identity)
  if (raw && remaining.length !== items.length) {
    if (remaining.length) storage.setItem(LEGACY_QUEUE_KEY, JSON.stringify(remaining))
    else storage.removeItem(LEGACY_QUEUE_KEY)
  }
  storage.removeItem(key)
}

// Firestore's stable transaction ID already provides server-side idempotency.
// Web Locks add optional cross-tab serialization; independent item keys avoid
// queue-wide read/modify/write races even in browsers without Web Locks.
export async function syncQueueEntries(storage, uid, accounts, sync, { onSyncError, onStorageError, shouldSync = () => true } = {}) {
  if (!shouldSync()) return 0
  try {
    migrateLegacyQueue(storage, uid)
  } catch {
    onStorageError?.()
  }
  let syncedCount = 0
  const attempted = new Set()
  // Two follow-up passes pick up mutations queued during a delayed sync. Keep
  // failures for the next independent trigger, and avoid an unbounded drain if
  // a different tab keeps appending new entries.
  const maxPasses = 3
  for (let pass = 0; pass < maxPasses; pass++) {
    if (!shouldSync()) break
    const pending = getQueueEntries(storage, uid).filter(item => !attempted.has(transactionIdentity(item)))
    if (!pending.length) break
    for (const item of pending) {
      if (!shouldSync()) return syncedCount
      // Another tab may have completed this item while we were awaiting an
      // earlier write. Recheck presence before replaying its immutable ID.
      const identity = transactionIdentity(item)
      attempted.add(identity)
      if (!getQueueEntries(storage, uid).some(current => transactionIdentity(current) === identity)) continue
      try {
        await sync(uid, item.col, item.data, accounts, item.transactionId || item.id)
      } catch {
        onSyncError?.()
        continue
      }
      syncedCount++
      try {
        removeSyncedEntry(storage, item)
      } catch {
        // It is safe to retry the same stable transaction ID if local cleanup
        // failed after Firestore confirmed it.
        onStorageError?.()
      }
    }
  }
  return syncedCount
}
