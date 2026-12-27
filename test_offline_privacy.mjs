import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import {
  LEGACY_QUEUE_KEY, enqueueQueueEntry, getQueueEntries, getQueueHold,
  isQueueStorageTrusted, setQueueStorageTrust, countPendingQueueEntries, setQueueHold,
} from './src/lib/offlineQueueCore.js'

// Exercise the real lifecycle implementation with synthetic localStorage,
// authentication, confirmation, locks and writes. Never import live Firebase.
const bundle = await build({
  stdin: {
    contents: 'export * from "./src/lib/offlineQueue.js"',
    resolveDir: process.cwd(), sourcefile: 'offline-privacy-test-entry.js',
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'offline-privacy-mock',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/(firebase|firestore|appFeedback)$/ }, args => ({path: args.path, namespace: 'mock'}))
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({
        loader: 'js',
        contents: args.path === './firebase'
          ? 'export const auth = {get currentUser() {return globalThis.fixtureUser}}'
          : args.path === './firestore'
          ? 'export const fsAddTransaction = (...args) => globalThis.fixtureSync(...args)'
          : 'export const createAccountFeedback = () => ({ notifyApp: () => {}, confirmApp: detail => globalThis.fixtureConfirm(detail) })',
      }))
    },
  }],
})
const queue = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

function freshStorage() {
  const entries = new Map()
  return {
    get length() { return entries.size },
    key(i) { return [...entries.keys()][i] ?? null },
    getItem(key) { return entries.get(key) ?? null },
    setItem(key, value) { entries.set(key, String(value)) },
    removeItem(key) { entries.delete(key) },
  }
}
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}
function setup({ online = true, locks = true } = {}) {
  globalThis.localStorage = freshStorage()
  globalThis.fixtureUser = {uid: 'fixture-a'}
  globalThis.fixtureSync = async () => {}
  globalThis.fixtureConfirm = async () => false
  globalThis.window = new EventTarget()
  let chain = Promise.resolve()
  const lock = { request(_name, callback) {
    const run = chain.then(callback)
    chain = run.catch(() => {})
    return run
  } }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: online, ...(locks ? {locks: lock} : {}) } })
}
function item(uid, id) { return { uid, id, transactionId: id, col: 'expenses', data: { amount: 10 }, queuedAt: 1 } }
function seed(uid, id) { enqueueQueueEntry(localStorage, item(uid, id)) }
function logout() { globalThis.fixtureUser = null }

test('default denies plaintext persistence; consent is per UID; implicit sign-out retains pending data', async () => {
  setup({ online: false })
  let prompts = 0
  globalThis.fixtureConfirm = async () => { prompts++; return false }
  await assert.rejects(queue.enqueueOfflineTransaction('fixture-a', 'expenses', { amount: 1 }, 'first'), /not stored offline/)
  assert.equal(getQueueEntries(localStorage).length, 0)
  assert.equal(isQueueStorageTrusted(localStorage, 'fixture-a'), false)
  globalThis.fixtureConfirm = async () => { prompts++; return true }
  await queue.enqueueOfflineTransaction('fixture-a', 'expenses', { amount: 1 }, 'first')
  await queue.enqueueOfflineTransaction('fixture-a', 'expenses', { amount: 2 }, 'second')
  assert.equal(prompts, 2)
  assert.equal(isQueueStorageTrusted(localStorage, 'fixture-a'), true)
  globalThis.fixtureUser = { uid: 'fixture-b' }
  queue.forgetOfflineDeviceTrustOnSessionChange('fixture-a')
  assert.deepEqual(queue.getOfflineQueue('fixture-a'), [])
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 2)
  assert.equal(isQueueStorageTrusted(localStorage, 'fixture-a'), false)
  assert.equal(isQueueStorageTrusted(localStorage, 'fixture-b'), false)
  globalThis.fixtureConfirm = async () => { prompts++; return false }
  await assert.rejects(queue.enqueueOfflineTransaction('fixture-b', 'expenses', { amount: 3 }, 'third'))
  assert.equal(prompts, 3)
})

test('no Web Locks: reject new local persistence, preserve and sync legacy records', async () => {
  setup({ locks: false })
  let prompts = 0
  globalThis.fixtureConfirm = async () => { prompts++; return true }
  await assert.rejects(queue.enqueueOfflineTransaction('fixture-a', 'expenses', { amount: 1 }, 'new'), /cannot safely coordinate/)
  assert.equal(prompts, 0)
  seed('fixture-a', 'legacy')
  await queue.processOfflineQueue('fixture-a')
  assert.deepEqual(getQueueEntries(localStorage), [])
})

test('explicit logout syncs first and clears only this account and its device trust', async () => {
  setup()
  seed('fixture-a', 'a')
  seed('fixture-b', 'b')
  setQueueStorageTrust(localStorage, 'fixture-a', true)
  setQueueStorageTrust(localStorage, 'fixture-b', true)
  let prompts = 0
  globalThis.fixtureConfirm = async () => { prompts++; return false }
  const synced = []
  globalThis.fixtureSync = async (...args) => { synced.push(args.at(-1)) }
  assert.equal(await queue.withOfflineQueueLogout('fixture-a', [], logout), true)
  assert.deepEqual(synced, ['a'])
  assert.equal(prompts, 0)
  assert.equal(isQueueStorageTrusted(localStorage, 'fixture-a'), false)
  assert.equal(isQueueStorageTrusted(localStorage, 'fixture-b'), true)
  assert.deepEqual(getQueueEntries(localStorage).map(row => row.uid), ['fixture-b'])
})

test('failed sync offers cancel or explicit scoped discard; cancelled logout preserves data', async () => {
  setup()
  seed('fixture-a', 'a')
  seed('fixture-b', 'b')
  globalThis.fixtureSync = async () => { throw new Error('simulated network failure') }
  let signedOut = false
  assert.equal(await queue.withOfflineQueueLogout('fixture-a', [], () => { signedOut = true }), false)
  assert.equal(signedOut, false)
  assert.equal(countPendingQueueEntries(localStorage, 'fixture-a').count, 1)
  globalThis.fixtureConfirm = async detail => {
    assert.match(detail.confirmLabel, /Discard my pending records/)
    return true
  }
  assert.equal(await queue.withOfflineQueueLogout('fixture-a', [], () => { signedOut = true }), true)
  assert.equal(signedOut, true)
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 0)
  assert.equal(getQueueEntries(localStorage, 'fixture-b').length, 1)
})

test('destructive action waits for an in-flight write and purges only after success, before afterPurge', async () => {
  setup()
  seed('fixture-a', 'first')
  seed('fixture-a', 'second')
  seed('fixture-b', 'other')
  const began = deferred()
  const release = deferred()
  globalThis.fixtureSync = async (...args) => {
    assert.equal(args.at(-1), 'first')
    began.resolve()
    await release.promise
  }
  const syncing = queue.processOfflineQueue('fixture-a')
  await began.promise
  let actionStarted = false
  const cleaning = queue.withOfflineQueueDestructiveAction('fixture-a', async () => {
    actionStarted = true
    assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 1)
  }, { afterPurge: async () => {
    assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 0)
    assert.equal(getQueueEntries(localStorage, 'fixture-b').length, 1)
  } })
  await Promise.resolve()
  assert.equal(actionStarted, false)
  release.resolve()
  await Promise.all([syncing, cleaning])
  assert.equal(actionStarted, true)
  assert.equal(getQueueHold(localStorage, 'fixture-a'), '')
})

test('failed destructive action retains pending data and stops replay until explicit resume', async () => {
  setup()
  seed('fixture-a', 'a')
  await assert.rejects(queue.withOfflineQueueDestructiveAction('fixture-a', async () => { throw new Error('simulated partial cleanup') }), /partial cleanup/)
  assert.equal(countPendingQueueEntries(localStorage, 'fixture-a').count, 1)
  assert.equal(getQueueHold(localStorage, 'fixture-a'), 'destructive-incomplete')
  let writes = 0
  globalThis.fixtureSync = async () => { writes++ }
  await queue.processOfflineQueue('fixture-a')
  assert.equal(writes, 0)
  assert.equal(await queue.resumeOfflineSync('fixture-a'), false)
  globalThis.fixtureConfirm = async () => true
  assert.equal(await queue.resumeOfflineSync('fixture-a'), true)
  assert.equal(writes, 1)
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 0)
})

test('no Web Locks with pending data blocks destructive operation, without consuming queue', async () => {
  setup({ locks: false })
  seed('fixture-a', 'a')
  let started = false
  await assert.rejects(queue.withOfflineQueueDestructiveAction('fixture-a', async () => { started = true }), /cannot wait for offline writes/)
  assert.equal(started, false)
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 1)
  assert.equal(getQueueHold(localStorage, 'fixture-a'), '')
})

test('an auth UID switch during synchronization prevents further writes for the old account', async () => {
  setup()
  seed('fixture-a', 'first')
  seed('fixture-a', 'second')
  let writes = 0
  globalThis.fixtureSync = async () => {
    writes++
    globalThis.fixtureUser = { uid: 'fixture-b' }
  }
  await queue.processOfflineQueue('fixture-a')
  assert.equal(writes, 1)
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 1)
  assert.equal(queue.getOfflineQueue('fixture-a').length, 0)
})

test('stale offline consent cannot enqueue after confirmed reset', async () => {
  setup()
  const asked = deferred()
  const grant = deferred()
  globalThis.fixtureConfirm = async () => { asked.resolve(); return grant.promise }
  const pending = queue.enqueueOfflineTransaction('fixture-a', 'expenses', { amount: 1 }, 'stale')
  await asked.promise
  await queue.withOfflineQueueDestructiveAction('fixture-a', async () => {})
  grant.resolve(true)
  await assert.rejects(pending, /state changed/)
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 0)
})

test('auth switch during logout prompt cannot log out the other user or discard its queue', async () => {
  setup({ online: false })
  seed('fixture-a', 'a')
  seed('fixture-b', 'b')
  globalThis.fixtureConfirm = async () => {
    globalThis.fixtureUser = { uid: 'fixture-b' }
    return true
  }
  let signedOut = false
  assert.equal(await queue.withOfflineQueueLogout('fixture-a', [], () => { signedOut = true }), false)
  assert.equal(signedOut, false)
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 1)
  assert.equal(getQueueEntries(localStorage, 'fixture-b').length, 1)
})

test('unreadable legacy storage is not erased during scoped sign-out', async () => {
  setup({ online: false })
  localStorage.setItem(LEGACY_QUEUE_KEY, 'unreadable older data')
  seed('fixture-a', 'a')
  seed('fixture-b', 'b')
  globalThis.fixtureConfirm = async detail => { assert.match(detail.message, /unknown ownership/); return true }
  assert.equal(await queue.withOfflineQueueLogout('fixture-a', [], logout), true)
  assert.equal(localStorage.getItem(LEGACY_QUEUE_KEY), 'unreadable older data')
  assert.equal(getQueueEntries(localStorage, 'fixture-a').length, 0)
  assert.equal(getQueueEntries(localStorage, 'fixture-b').length, 1)
})

test('backup guard rejects pending, held, offline and no-lock without touching local data', async () => {
  setup()
  seed('fixture-a','pending')
  let writes=0
  const action=async()=>{writes+=1}
  await assert.rejects(queue.withOfflineQueueBackupAction('fixture-a',action), {code:'offline/backup-pending',message:/pending records/})
  assert.equal(getQueueEntries(localStorage,'fixture-a').length,1)
  setup()
  setQueueHold(localStorage,'fixture-a','destructive-incomplete')
  await assert.rejects(queue.withOfflineQueueBackupAction('fixture-a',action), {code:'offline/backup-held',message:/paused/})
  assert.equal(getQueueHold(localStorage,'fixture-a'),'destructive-incomplete')
  setup()
  localStorage.setItem(LEGACY_QUEUE_KEY,'unreadable older data')
  await assert.rejects(queue.withOfflineQueueBackupAction('fixture-a',action),{code:'offline/backup-unknown',message:/older offline records/})
  assert.equal(localStorage.getItem(LEGACY_QUEUE_KEY),'unreadable older data')
  setup({locks:false})
  await assert.rejects(queue.withOfflineQueueBackupAction('fixture-a',action),{code:'offline/backup-lock',message:/Web Locks/})
  setup({online:false})
  await assert.rejects(queue.withOfflineQueueBackupAction('fixture-a',action),{code:'offline/backup-connection',message:/Reconnect/})
  assert.equal(writes,0)
})
test('backup guard prevents local enqueue and rechecks account after action',async()=>{
  setup()
  const inside=deferred(),complete=deferred()
  const running=queue.withOfflineQueueBackupAction('fixture-a',async()=>{inside.resolve();await complete.promise;return 'backup'})
  await inside.promise
  await assert.rejects(queue.enqueueOfflineTransaction('fixture-a','expenses',{amount:1},'racing'),/in progress/)
  assert.equal(queue.getOfflineDeviceStatus('fixture-a').busy,true)
  await assert.rejects(queue.withOfflineQueueBackupAction('fixture-a',async()=>{}),{code:'offline/backup-busy'})
  complete.resolve()
  assert.equal(await running,'backup')
  assert.equal(queue.getOfflineDeviceStatus('fixture-a').busy,false)
  await assert.rejects(queue.withOfflineQueueBackupAction('fixture-a',async()=>{globalThis.fixtureUser={uid:'fixture-b'}}),{code:'offline/backup-account',message:/account changed/})
  assert.equal(getQueueEntries(localStorage).length,0)
})
