import test from 'node:test'
import assert from 'node:assert/strict'
import { ACCOUNT_DATA_COLLECTIONS, applyAccountSnapshot, createAccountHydration, createUidGenerationGuard, isAccountHydrated } from './src/lib/accountHydration.js'

test('UID generation rejects old callbacks across direct account switches and re-signin', () => {
  let uid = 'synthetic-a'
  const guard = createUidGenerationGuard(() => uid)
  const oldA = guard.begin(uid)
  assert.equal(oldA(), true)
  uid = 'synthetic-b'
  assert.equal(oldA(), false) // Even before the new auth observer runs.
  const b = guard.begin(uid)
  assert.equal(b(), true)
  uid = 'synthetic-a'
  const newA = guard.begin(uid)
  assert.equal(oldA(), false)
  assert.equal(b(), false)
  assert.equal(newA(), true)
  guard.close()
  assert.equal(newA(), false)
  assert.equal(guard.begin(uid)(), false)
})

test('protected data is gated until every current-account collection and profile hydrates', () => {
  let state = createAccountHydration('synthetic-b')
  assert.equal(isAccountHydrated(state, 'synthetic-b'), false)
  const previous = state
  assert.equal(applyAccountSnapshot(state, 'synthetic-a', 'income', [{ _id: 'private-a' }]), previous)
  for (const collection of ACCOUNT_DATA_COLLECTIONS) {
    state = applyAccountSnapshot(state, 'synthetic-b', collection, [])
    assert.equal(isAccountHydrated(state, 'synthetic-b'), false)
  }
  state = applyAccountSnapshot(state, 'synthetic-b', 'profile', { currency: 'PHP' })
  assert.equal(isAccountHydrated(state, 'synthetic-b'), true)
  assert.equal(isAccountHydrated(state, 'synthetic-a'), false)
  assert.deepEqual(state.data.income, [])
  const oldState = state
  state = applyAccountSnapshot(state, 'synthetic-b', 'income', [{ _id: 'synthetic-b-record' }])
  assert.deepEqual(oldState.data.income, [])
  assert.equal(state.data.income[0]._id, 'synthetic-b-record')
  assert.equal(isAccountHydrated(createAccountHydration('synthetic-c'), 'synthetic-c'), false)
})
