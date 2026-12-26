import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LEGACY_QUEUE_KEY, enqueueQueueEntry, getQueueEntries,
  migrateLegacyQueue, syncQueueEntries,
} from './src/lib/offlineQueueCore.js'

function memoryStorage() {
  const entries = new Map()
  return {
    get length() { return entries.size },
    key(i) { return [...entries.keys()][i] ?? null },
    getItem(key) { return entries.get(key) ?? null },
    setItem(key, value) { entries.set(key, String(value)) },
    removeItem(key) { entries.delete(key) },
  }
}
function entry(uid, id, queuedAt = 1, transactionId = id) {
  return { uid, id, transactionId, col: 'expenses', data: { amount: 10 }, queuedAt }
}
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

test('delayed sync drains newly added same-UID IDs and preserves failed and other-UID IDs', async () => {
  const storage = memoryStorage()
  storage.setItem(LEGACY_QUEUE_KEY, JSON.stringify([entry('a', 'old'), entry('a', 'failed', 2), entry('b', 'other', 3)]))
  const started = deferred()
  const release = deferred()
  const attempts = []
  const processing = syncQueueEntries(storage, 'a', [], async (uid, col, data, accounts, id) => {
    attempts.push([uid, id])
    if (id === 'old') {
      started.resolve()
      await release.promise
    } else if (id === 'failed' || id === 'new-failed') {
      throw new Error('synthetic failure')
    }
  })
  await started.promise
  enqueueQueueEntry(storage, entry('a', 'new', 4))
  enqueueQueueEntry(storage, entry('b', 'other-new', 5))
  enqueueQueueEntry(storage, entry('a', 'new-failed', 6))
  release.resolve()
  assert.equal(await processing, 2)
  assert.deepEqual(attempts, [['a', 'old'], ['a', 'failed'], ['a', 'new'], ['a', 'new-failed']])
  assert.deepEqual(getQueueEntries(storage).map(x => x.transactionId), ['failed', 'other', 'other-new', 'new-failed'])
  assert.deepEqual(JSON.parse(storage.getItem(LEGACY_QUEUE_KEY)).map(item => item.uid), ['b'])
})

test('simultaneous sync for separate users never replaces the other queue', async () => {
  const storage = memoryStorage()
  enqueueQueueEntry(storage, entry('a', 'same-id'))
  enqueueQueueEntry(storage, entry('b', 'same-id'))
  const release = deferred()
  const began = deferred()
  const processingA = syncQueueEntries(storage, 'a', [], async () => {
    began.resolve()
    await release.promise
  })
  await began.promise
  assert.equal(await syncQueueEntries(storage, 'b', [], async () => {}), 1)
  enqueueQueueEntry(storage, entry('b', 'later'))
  release.resolve()
  assert.equal(await processingA, 1)
  assert.deepEqual(getQueueEntries(storage).map(x => [x.uid, x.transactionId]), [['b', 'later']])
})

test('same UID and transaction ID deduplicate; old ID is preserved for retry', async () => {
  const storage = memoryStorage()
  const legacy = entry('a', 'legacy')
  delete legacy.transactionId
  storage.setItem(LEGACY_QUEUE_KEY, JSON.stringify([legacy]))
  migrateLegacyQueue(storage)
  assert.equal(enqueueQueueEntry(storage, entry('a', 'duplicate', 2, 'legacy')), true)
  const ids = []
  assert.equal(await syncQueueEntries(storage, 'a', [], async (...args) => {
    ids.push(args.at(-1))
    throw new Error('retry first attempt')
  }), 0)
  assert.equal(await syncQueueEntries(storage, 'a', [], async (...args) => ids.push(args.at(-1))), 1)
  assert.deepEqual(ids, ['legacy', 'legacy'])
  assert.deepEqual(getQueueEntries(storage), [])
})

test('continuous enqueues cannot keep one synchronization running indefinitely', async () => {
  const storage = memoryStorage()
  enqueueQueueEntry(storage, entry('a', 'first'))
  const ids = []
  const synced = await syncQueueEntries(storage, 'a', [], async (uid, col, data, accounts, id) => {
    ids.push(id)
    enqueueQueueEntry(storage, entry(uid, 'follow-up-' + ids.length))
  })
  assert.equal(synced, 3)
  assert.deepEqual(ids, ['first', 'follow-up-1', 'follow-up-2'])
  assert.deepEqual(getQueueEntries(storage).map(item => item.transactionId), ['follow-up-3'])
})

test('lost acknowledgement retries the identical ID without a duplicate server balance adjustment', async () => {
  const storage = memoryStorage()
  enqueueQueueEntry(storage, entry('a', 'ack-lost'))
  const committed = new Set()
  let balance = 100
  const attempts = []
  const server = async (uid, col, data, accounts, id) => {
    attempts.push(id)
    if (!committed.has(id)) {
      committed.add(id)
      balance -= data.amount
      throw new Error('synthetic acknowledgement loss after commit')
    }
  }
  assert.equal(await syncQueueEntries(storage, 'a', [], server), 0)
  assert.deepEqual(getQueueEntries(storage).map(item => item.transactionId), ['ack-lost'])
  assert.equal(await syncQueueEntries(storage, 'a', [], server), 1)
  assert.deepEqual(attempts, ['ack-lost', 'ack-lost'])
  assert.equal(balance, 90)
  assert.deepEqual(getQueueEntries(storage), [])
})

test('same-UID tabs replay stable IDs safely even without Web Locks', async () => {
  const storage = memoryStorage()
  enqueueQueueEntry(storage, entry('a', 'shared'))
  const began = deferred()
  const release = deferred()
  const committed = new Set()
  let balance = 100
  const server = async (uid, col, data, accounts, id) => {
    if (committed.has(id)) return
    committed.add(id)
    balance -= data.amount
  }
  const tabA = syncQueueEntries(storage, 'a', [], async (...args) => {
    began.resolve()
    await release.promise
    return server(...args)
  })
  await began.promise
  enqueueQueueEntry(storage, entry('a', 'second', 2))
  assert.equal(await syncQueueEntries(storage, 'a', [], server), 2)
  enqueueQueueEntry(storage, entry('a', 'third', 3))
  release.resolve()
  assert.equal(await tabA, 2)
  assert.deepEqual([...committed], ['shared', 'second', 'third'])
  assert.equal(balance, 70)
  assert.deepEqual(getQueueEntries(storage), [])
})
