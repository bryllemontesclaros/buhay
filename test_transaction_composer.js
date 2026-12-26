import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initializeComposerAccountId,
  resolveComposerAccountId,
  composerAccountIsLinked,
  tryBeginTransactionSubmit,
  endTransactionSubmit,
  getComposerSubmitId,
  getComposerAccountError,
  canDismissTransactionComposer,
} from './src/lib/transactionComposerState.js'

test('account defaults initialize once; explicit ledger-only choices remain blank', () => {
  const defaultId = 'synthetic-checking'
  assert.equal(initializeComposerAccountId(undefined, ''), undefined)
  assert.equal(initializeComposerAccountId(undefined, defaultId), defaultId)
  assert.equal(initializeComposerAccountId('', defaultId), '')
  assert.equal(resolveComposerAccountId('', defaultId), '')
  assert.equal(resolveComposerAccountId(undefined, ''), '')
  assert.equal(resolveComposerAccountId(undefined, defaultId), defaultId)
  assert.equal(resolveComposerAccountId('synthetic-savings', defaultId), 'synthetic-savings')
})

test('ledger-only and unchanged reference-only entries are not balance linked', () => {
  const reference = { accountId: 'synthetic-checking', accountBalanceLinked: false }
  assert.equal(composerAccountIsLinked('', reference), false)
  assert.equal(composerAccountIsLinked('', null), false)
  assert.equal(composerAccountIsLinked(reference.accountId, reference), false)
  assert.equal(composerAccountIsLinked('synthetic-savings', reference), true)
  assert.equal(composerAccountIsLinked(reference.accountId, null), true)
  assert.equal(composerAccountIsLinked(reference.accountId, { ...reference, accountBalanceLinked: true }), true)
})

test('submission lock is synchronous and independent for each composer', async () => {
  const quickAdd = { current: false }
  const calendar = { current: false }
  let writes = 0
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  async function save() {
    if (!tryBeginTransactionSubmit(quickAdd)) return false
    writes += 1
    await pending
    endTransactionSubmit(quickAdd)
    return true
  }
  const first = save()
  assert.equal(await save(), false)
  assert.equal(writes, 1)
  assert.equal(tryBeginTransactionSubmit(calendar), true)
  endTransactionSubmit(calendar)
  finish()
  assert.equal(await first, true)
  assert.equal(await save(), true)
  assert.equal(writes, 2)
})

test('an unchanged failed attempt retains its ID; changed or independently started entries receive new IDs', () => {
  let next = 0
  const createId = () => `synthetic-tx-${++next}`
  const attempt = { current: null }
  const scope = ['synthetic-user', 'expenses']
  const payload = { type: 'expense', amount: 125, accountId: '', accountBalanceLinked: false }
  const first = getComposerSubmitId(attempt, scope, payload, createId)
  assert.equal(getComposerSubmitId(attempt, scope, { ...payload }, createId), first)
  assert.notEqual(getComposerSubmitId(attempt, scope, { ...payload, amount: 250 }, createId), first)
  assert.notEqual(getComposerSubmitId({ current: null }, scope, payload, createId), first)
})

test('a synchronously shared lock blocks sheet dismissal until the child finishes', () => {
  const sheetLock = { current: false }
  let closeCount = 0
  const requestClose = () => { if (canDismissTransactionComposer(sheetLock)) closeCount += 1 }
  assert.equal(tryBeginTransactionSubmit(sheetLock), true)
  requestClose() // Backdrop or X click before React renders the busy state.
  assert.equal(closeCount, 0)
  assert.equal(tryBeginTransactionSubmit(sheetLock), false)
  endTransactionSubmit(sheetLock)
  requestClose()
  assert.equal(closeCount, 1)
})

test('deleted accounts block saving until replaced or explicitly cleared', () => {
  const oldId = 'synthetic-deleted-account'
  const accounts = [{ _id: 'synthetic-current-account' }]
  assert.match(getComposerAccountError(oldId, accounts), /no longer available/)
  assert.match(getComposerAccountError(oldId, []), /no longer available/)
  assert.equal(getComposerAccountError(accounts[0]._id, accounts), null)
  assert.equal(getComposerAccountError('', accounts), null)
  assert.equal(getComposerAccountError('', []), null)
})
