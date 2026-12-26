// Keep each mutation in its own storage entry. Synchronizing one transaction
// must never overwrite a queue snapshot captured before an async network call.
export const LEGACY_QUEUE_KEY = 'buhay_offline_mutation_queue'
const ENTRY_PREFIX = `${LEGACY_QUEUE_KEY}:item:`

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
    return { raw, items: Array.isArray(parsed) ? parsed : [] }
  } catch {
    return { raw, items: [] }
  }
}

export function getQueueEntries(storage) {
  const entries = new Map()
  for (const item of readLegacyQueue(storage).items) {
    const identity = transactionIdentity(item)
    if (identity) entries.set(identity, item)
  }
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (!key?.startsWith(ENTRY_PREFIX)) continue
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
export function migrateLegacyQueue(storage) {
  const { raw, items } = readLegacyQueue(storage)
  if (!raw || !items.length) return
  let complete = true
  for (const item of items) {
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
  if (complete && storage.getItem(LEGACY_QUEUE_KEY) === raw) storage.removeItem(LEGACY_QUEUE_KEY)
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
export async function syncQueueEntries(storage, uid, accounts, sync, { onSyncError, onStorageError } = {}) {
  try {
    migrateLegacyQueue(storage)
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
    const pending = getQueueEntries(storage).filter(item => item.uid === uid && !attempted.has(transactionIdentity(item)))
    if (!pending.length) break
    for (const item of pending) {
      // Another tab may have completed this item while we were awaiting an
      // earlier write. Recheck presence before replaying its immutable ID.
      const identity = transactionIdentity(item)
      attempted.add(identity)
      if (!getQueueEntries(storage).some(current => transactionIdentity(current) === identity)) continue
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
