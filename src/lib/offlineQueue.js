import { notifyApp } from './appFeedback'
import { fsAddTransaction } from './firestore'
import { enqueueQueueEntry, getQueueEntries, syncQueueEntries } from './offlineQueueCore'

const QUEUE_LOCK = 'buhay-offline-mutations'

export function getOfflineQueue() {
  try {
    return getQueueEntries(localStorage)
  } catch {
    return []
  }
}

export function createOfflineTransactionId() {
  return `tx_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
}

export function enqueueOfflineTransaction(uid, col, data, transactionId = createOfflineTransactionId()) {
  const item = {
    id: `offline_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    transactionId,
    uid,
    col,
    data,
    queuedAt: Date.now(),
  }
  let result
  try {
    result = enqueueQueueEntry(localStorage, item)
  } catch {
    result = false
  }
  if (!result) {
    notifyApp({ title: 'Could not save offline', message: 'Your browser could not store this transaction locally. Please try again when connected.', tone: 'error' })
    return false
  }
  if (result !== true) {
    notifyApp({
      title: 'Saved Offline 📡',
      message: 'Your transaction was saved locally and will auto-sync when online.',
      tone: 'info',
    })
  }
  return result
}

const processingQueues = new Map()

async function withQueueLock(fn) {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : null
  if (!locks?.request) return fn()
  let started = false
  try {
    return await locks.request(QUEUE_LOCK, () => {
      started = true
      return fn()
    })
  } catch (error) {
    // Some browser contexts expose Web Locks but disallow their use. Keep
    // per-item storage and the backend's stable transaction ID as the fallback.
    if (started) throw error
    return fn()
  }
}

export async function processOfflineQueue(uid, accounts = []) {
  if (!uid) return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  if (processingQueues.has(uid)) return processingQueues.get(uid)

  const processing = Promise.resolve().then(() => withQueueLock(() => processQueueForUser(uid, accounts)))
  processingQueues.set(uid, processing)
  try {
    return await processing
  } finally {
    if (processingQueues.get(uid) === processing) processingQueues.delete(uid)
  }
}

async function processQueueForUser(uid, accounts) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  let syncedCount
  try {
    syncedCount = await syncQueueEntries(localStorage, uid, accounts, fsAddTransaction, {
      onSyncError: () => console.warn('An offline transaction could not sync; it remains queued.'),
      onStorageError: () => console.warn('Offline queue storage could not be updated; unsynced items will be retried.'),
    })
  } catch {
    console.warn('Could not read the offline transaction queue.')
    return
  }

  if (syncedCount > 0) {
    notifyApp({
      title: 'Back Online! ⚡',
      message: `Synced ${syncedCount} offline transaction(s) to Buhay.`,
      tone: 'success',
    })
  }
}
