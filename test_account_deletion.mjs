import { build } from 'esbuild'

// Actual cleanup and finalization APIs, isolated from real Firebase credentials.
const firestore = `
  const rows = new Map()
  const toPath = args => args.filter(x => x != null).map(x => x.path || x).join('/')
  export const doc = (...args) => ({ path: toPath(args) })
  export const collection = doc
  export const seed = (path, data) => rows.set(path, structuredClone(data))
  export const read = path => structuredClone(rows.get(path))
  export const clear = () => rows.clear()
  const snapshot = path => ({ ref: doc(path), id: path.split('/').at(-1), exists: () => rows.has(path), data: () => read(path) })
  export const getDocFromServer = async ref => snapshot(ref.path)
  export const getDoc = getDocFromServer
  export const getDocsFromServer = async ref => ({
    docs: [...rows.keys()].filter(path => path.startsWith(ref.path + '/') && !path.slice(ref.path.length + 1).includes('/')).map(snapshot),
  })
  export const getDocs = getDocsFromServer
  export const setDoc = async (ref, data, options = {}) => rows.set(ref.path, structuredClone(options.merge ? {...(rows.get(ref.path) || {}), ...data} : data))
  export const deleteDoc = async ref => rows.delete(ref.path)
  export const writeBatch = () => {
    const deletes = []
    return {
      delete(ref) { deletes.push(ref.path) },
      async commit() { deletes.forEach(path => rows.delete(path)) },
    }
  }
  const forbidden = () => { throw new Error('Unexpected Firebase call in deletion test') }
  export const addDoc = forbidden
  export const updateDoc = forbidden
  export const deleteField = forbidden
  export const query = forbidden
  export const orderBy = forbidden
  export const onSnapshot = forbidden
  export const increment = forbidden
`
const storage = `
  export const ref = (_storage, fullPath) => ({ fullPath })
  let calls = 0
  let failOn = 0
  export function configureFailure(call = 0) { calls = 0; failOn = call }
  export async function list() {
    calls++
    if (calls === failOn) throw new Error('synthetic final listing failed')
    return { items: [], prefixes: [] }
  }
  export const deleteObject = () => { throw new Error('Unexpected object deletion') }
  export const uploadBytes = deleteObject
`
const testSource = `
  import assert from 'node:assert/strict'
  import { seed, read, clear } from 'firebase/firestore'
  import { configureFailure } from 'firebase/storage'
  import { auth } from './src/lib/firebase'
  import { fsDeleteAccountData, fsFinalizeAccountDeletion } from './src/lib/api/users'
  import { getAccountDeletionState, setAccountDeletionState, subscribeAccountDeletion } from './src/lib/accountDeletion'

  const uid = 'fixture'
  const root = 'users/' + uid
  const profile = root + '/profile/main'
  const fixture = () => {
    clear()
    configureFailure()
    auth.currentUser = { uid }
    seed(root, { marker: 'old' })
    seed(profile, { currency: 'PHP', displayName: 'Private', email: 'private@example.invalid' })
    seed(root + '/profile/old', { legacy: true })
    seed(root + '/expenses/old', { amount: 1 })
  }

  fixture()
  // Failure in final Storage check, after known records are gone, leaves
  // profile/main in place for recovery and never attempts Auth deletion.
  configureFailure(3)
  await assert.rejects(() => fsDeleteAccountData(uid), error => error.code === 'cleanup/receipts-incomplete')
  assert.equal(read(profile).deletionPending, true)
  assert.equal(read(profile).displayName, 'Private')
  assert.equal(auth.currentUser.uid, uid)

  fixture()
  await fsDeleteAccountData(uid)
  assert.equal(read(profile).deletionPending, true)
  assert.equal(read(root), undefined)
  assert.equal(read(root + '/profile/old'), undefined)
  assert.equal(read(root + '/expenses/old'), undefined)
  let authDeleted = false
  await fsFinalizeAccountDeletion(uid, async () => {
    assert.equal(read(profile), undefined)
    authDeleted = true
    auth.currentUser = null
  })
  assert.equal(authDeleted, true)
  assert.equal(read(profile), undefined)

  fixture()
  await fsDeleteAccountData(uid)
  await assert.rejects(() => fsFinalizeAccountDeletion(uid, async () => {
    assert.equal(read(profile), undefined)
    throw new Error('synthetic auth deletion failed')
  }), /synthetic auth deletion failed/)
  const recovered = read(profile)
  assert.deepEqual(Object.keys(recovered).sort(), ['deletionPending', 'onboardedAt'])
  assert.equal(recovered.deletionPending, true)
  assert.equal(auth.currentUser.uid, uid)

  // An account switch never leaves a recovery profile in the new account.
  fixture()
  await fsDeleteAccountData(uid)
  await assert.rejects(() => fsFinalizeAccountDeletion(uid, async () => {
    auth.currentUser = { uid: 'other' }
    throw new Error('changed account')
  }), /changed account/)
  assert.equal(read(profile), undefined)
  assert.equal(read('users/other/profile/main'), undefined)

  let events = 0
  const stop = subscribeAccountDeletion(() => events++)
  setAccountDeletionState(uid, 'active')
  assert.equal(getAccountDeletionState(uid), 'active')
  assert.equal(getAccountDeletionState('other'), 'idle')
  setAccountDeletionState(uid, 'needs-retry')
  assert.equal(getAccountDeletionState(uid), 'needs-retry')
  setAccountDeletionState(uid, 'idle')
  assert.equal(events, 3)
  stop()
  console.log('Account cleanup/finalization failure and recovery regressions passed (mock Firebase).')
`
const result = await build({
  stdin: { contents: testSource, resolveDir: process.cwd(), sourcefile: 'mock-account-deletion-entry.js' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  plugins: [{
    name: 'firebase-mock',
    setup(builder) {
      builder.onResolve({ filter: /^firebase\/(firestore|storage)$/ }, args => ({ path: args.path, namespace: 'mock' }))
      builder.onResolve({ filter: /^(\.\.\/|\.\/)(?:src\/lib\/)?firebase$/ }, () => ({ path: 'app-firebase', namespace: 'mock' }))
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({
        loader: 'js',
        contents: args.path === 'firebase/firestore' ? firestore
          : args.path === 'firebase/storage' ? storage
          : 'export const db = null; export const storage = null; export const auth = { currentUser: null };',
      }))
    },
  }],
})
await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
