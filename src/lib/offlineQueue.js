import { notifyApp } from './appFeedback'
import { fsAddTransaction } from './firestore'

const OFFLINE_QUEUE_KEY = 'buhay_offline_mutation_queue'

export function getOfflineQueue() {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveOfflineQueue(queue) {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue))
    return true
  } catch (e) {
    console.warn('Failed to save offline queue:', e)
    return false
  }
}

export function createOfflineTransactionId() {
  return `tx_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
}

export function enqueueOfflineTransaction(uid, col, data, transactionId = createOfflineTransactionId()) {
  const queue = getOfflineQueue()
  if (queue.some(item => item.uid === uid && item.transactionId === transactionId)) return true
  const item = {
    id: `offline_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    transactionId,
    uid,
    col,
    data,
    queuedAt: Date.now(),
  }
  queue.push(item)
  if (!saveOfflineQueue(queue)) {
    notifyApp({ title: 'Could not save offline', message: 'Your browser could not store this transaction locally. Please try again when connected.', tone: 'error' })
    return false
  }
  notifyApp({
    title: 'Saved Offline 📡',
    message: 'Your transaction was saved locally and will auto-sync when online.',
    tone: 'info',
  })
  return item
}

const processingQueues = new Map()

export async function processOfflineQueue(uid, accounts = []) {
  if (!uid) return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  if (processingQueues.has(uid)) return processingQueues.get(uid)

  const processing = processQueueForUser(uid, accounts)
  processingQueues.set(uid, processing)
  try {
    return await processing
  } finally {
    if (processingQueues.get(uid) === processing) processingQueues.delete(uid)
  }
}

async function processQueueForUser(uid, accounts) {
  const queue = getOfflineQueue()
  const userQueue = queue.filter(item => item.uid === uid)
  if (!userQueue.length) return

  let syncedCount = 0
  const remaining = queue.filter(item => item.uid !== uid)

  for (const item of userQueue) {
    try {
      await fsAddTransaction(uid, item.col, item.data, accounts, item.transactionId || item.id)
      syncedCount++
    } catch (e) {
      console.warn('Failed to sync offline item:', item, e)
      remaining.push(item)
    }
  }

  saveOfflineQueue(remaining)

  if (syncedCount > 0) {
    notifyApp({
      title: 'Back Online! ⚡',
      message: `Synced ${syncedCount} offline transaction(s) to Buhay.`,
      tone: 'success',
    })
  }
}
