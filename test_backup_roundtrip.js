import assert from 'node:assert/strict'
import {
  BACKUP_COLLECTION_KEYS,
  BACKUP_PROFILE_KEYS,
  buildBackupPayload,
  parseBackupPayload,
  prepareBackupRestore,
  planBackupRestore,
} from './src/lib/backup.js'

const parse = value => parseBackupPayload(JSON.stringify(value))
const prepare = normalized => prepareBackupRestore(normalized, col => `legacy-${col}`)
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const portable = {
  currency: 'USD',
  dailyBalanceOverrides: { '2026-12-15': 120, '2026-12-16': 0 },
  monthStartBalances: { '2026-12': 100 },
  notificationPrefs: { bills: false },
  cryptoPrices: { TEST: { php: 20, usd: 2, updatedAt: 1 } },
  cryptoForexRate: 10,
  preferredSpace: 'buhay',
}
const protectedProfile = {
  displayName: 'Existing Account',
  email: 'local-test@example.invalid',
  onboardedAt: 10,
  importUsage: { '2026-12': 5 },
  billingStatus: 'fixture-only',
  privacyMode: true,
}
const data = Object.fromEntries(BACKUP_COLLECTION_KEYS.map(key => [key, []]))
data.accounts = [{ _id: 'account1', balance: 120, createdAt: 1 }]
data.balanceOverrideLog = [
  { _id: 'audit1', action: 'set', dateKey: '2026-12-15', amount: 120, createdAt: 2 },
  { _id: 'audit2', action: 'clear', dateKey: '2026-12-16', amount: 0, createdAt: 3 },
]
data.receipts = [{ _id: 'receipt1', imagePath: 'users/fixture/receipts/example.png', createdAt: 5 }]
data.income = [{ _id: 'income1', accountId: 'account1', amount: 25, createdAt: 4 }]
const v4 = buildBackupPayload(data, { ...portable, ...protectedProfile })
assert.equal(v4.version, 4)
assert.deepEqual(v4.data.profile, portable)
assert.equal(v4.counts.balanceOverrideLog, 2)
assert.ok(!has(v4.user, 'email'))
assert.deepEqual(parse(v4).normalized, { ...data, profile: portable })
const prepared = prepare(parse(v4).normalized)
assert.equal(prepared.balanceOverrideLog[0].id, 'audit1')
assert.equal(prepared.income[0].data.accountId, 'account1')
assert.equal(prepared.receipts[0].data.imagePath, 'users/fixture/receipts/example.png')

// Full replacement clears explicit empties, restores the audit log, and
// preserves receiving-account identity, usage, and privacy controls.
const original = Object.fromEntries(BACKUP_COLLECTION_KEYS.map(key => [key, []]))
original.accounts = [{ id: 'old', data: { balance: 9 } }]
original.expenses = [{ id: 'oldExpense', data: { amount: 10 } }]
original.balanceOverrideLog = [{ id: 'oldAudit', data: { amount: 7 } }]
original.profile = { ...protectedProfile, currency: 'PHP', dailyBalanceOverrides: { '2026-10-31': 99 } }
const operations = planBackupRestore(prepared, original, 'replace')
const profileOp = operations.find(op => op.col === 'profile')
assert.deepEqual(profileOp.after, { ...protectedProfile, ...portable })
assert.deepEqual(profileOp.profileKeys, BACKUP_PROFILE_KEYS)
assert.deepEqual(profileOp.before, original.profile)
assert.ok(operations.some(op => op.col === 'expenses' && op.id === 'oldExpense' && op.after === null))
assert.ok(operations.some(op => op.col === 'balanceOverrideLog' && op.id === 'audit2' && op.after.amount === 0))
assert.ok(operations.findIndex(op => op.after === null) > operations.lastIndexOf(profileOp))
assert.ok(operations.every(op => op.col === 'profile' || !has(op.after || {}, '_id')))

// A legacy flat payload supports id aliases and may have omitted collections.
const legacyV1 = parse({ version: 1, income: [{ id: 'oldIncome', amount: 40 }], profile: { currency: 'PHP' } })
assert.deepEqual(Object.keys(legacyV1.normalized), ['income', 'profile'])
assert.equal(prepare(legacyV1.normalized).income[0].id, 'oldIncome')
// A wrapped v2 may carry its profile outside the data envelope.
const legacyV2 = parse({ version: 2, data: { receipts: [], calendarEvents: null }, profile: { currency: 'USD', importUsage: {} } })
assert.deepEqual(legacyV2.normalized, { receipts: [], profile: { currency: 'USD' } })
// v3 user metadata is not an authoritative profile; logs absent from that
// format must survive both merge and replacement. Null doesn't mean empty.
const legacyV3 = parse({ version: 3, user: { currency: 'USD' }, data: { income: [], accounts: null } })
assert.deepEqual(legacyV3.normalized, { income: [] })
const partial = prepare(legacyV3.normalized)
const partialOriginal = {
  income: [{ id: 'original-income', data: { amount: 100 } }],
  balanceOverrideLog: [{ id: 'original-audit', data: { amount: 100 } }],
  profile: { dailyBalanceOverrides: { '2026-12-01': 99 } },
}
assert.deepEqual(planBackupRestore(partial, partialOriginal, 'replace'), [
  { col: 'income', id: 'original-income', before: { amount: 100 }, after: null },
])
assert.deepEqual(planBackupRestore(partial, partialOriginal, 'merge'), [])
// Old backups without ids can still be imported; new v4 exports need ids.
assert.equal(prepare(parse({ version: 1, income: [{ amount: 1 }] }).normalized).income[0].id, 'legacy-income')

// An explicit empty collection is valid. An omitted or empty profile is a
// no-op. An explicit empty profile map clears only that map during replace.
assert.deepEqual(parse({ version: 4, data: { balanceOverrideLog: [] } }).normalized, { balanceOverrideLog: [] })
assert.deepEqual(parse(buildBackupPayload({}, {})).normalized, { profile: {} })
assert.deepEqual(planBackupRestore(prepare({ profile: {} }), original, 'replace'), [])
assert.deepEqual(planBackupRestore(prepare({ profile: {} }), original, 'merge'), [])
const clearOverrideMap = planBackupRestore(prepare({ profile: { dailyBalanceOverrides: {} } }), original, 'replace')[0]
assert.deepEqual(clearOverrideMap.after, { ...original.profile, dailyBalanceOverrides: {} })
assert.deepEqual(clearOverrideMap.profileKeys, ['dailyBalanceOverrides'])
const partialProfile = planBackupRestore(prepare({ profile: { currency: 'USD' } }), original, 'replace')[0]
assert.deepEqual(partialProfile.after, { ...original.profile, currency: 'USD' })
assert.deepEqual(partialProfile.profileKeys, ['currency'])
const mergeProfile = planBackupRestore(
  prepare({ profile: { dailyBalanceOverrides: { '2026-12-15': 120 }, billingStatus: 'untrusted' } }),
  original, 'merge',
)[0]
assert.deepEqual(mergeProfile.profileKeys, ['dailyBalanceOverrides'])
assert.deepEqual(mergeProfile.after.dailyBalanceOverrides, { '2026-10-31': 99, '2026-12-15': 120 })
assert.equal(mergeProfile.after.billingStatus, protectedProfile.billingStatus)

// Older Firebase records occasionally contain date-like values. They are
// converted to epoch milliseconds, matching Buhay's normal timestamps.
class FakeTimestamp {
  toMillis() { return 42 }
}
const dateBackup = buildBackupPayload({
  income: [{ _id: 'date-row', createdAt: new FakeTimestamp(), updatedAt: new Date(43), removed: undefined }],
}, { cryptoPrices: { TEST: { updatedAt: new FakeTimestamp() } } })
assert.deepEqual(parse(dateBackup).normalized, {
  income: [{ _id: 'date-row', createdAt: 42, updatedAt: 43 }],
  profile: { cryptoPrices: { TEST: { updatedAt: 42 } } },
})
assert.equal(parse({ version: 3, data: { accounts: [{ _id: 'time', createdAt: { seconds: 3, nanoseconds: 4_000_000 } }] } }).normalized.accounts[0].createdAt, 3004)

// Malformed collections/rows, invalid/duplicate ids, unrecognized versions
// and protected-only legacy profiles cannot become accidental clear requests.
for (const bad of [
  { version: 4, data: { accounts: null } },
  { version: 4, data: { accounts: {} } },
  { version: 4, data: { accounts: [null] } },
  { version: 4, data: { accounts: [{ balance: 1 }] } },
  { version: 3, data: { accounts: [{ _id: 'a/b' }] } },
  { version: 3, data: { accounts: [{ _id: 'a' }, { _id: 'a' }] } },
  { version: 4, data: { profile: { dailyBalanceOverrides: [] } } },
  { version: 99, data: { accounts: [] } },
  { version: 2, profile: { billingStatus: 'untrusted' } },
  { version: 4, data: { profile: { currency: 12 } } },
  { unknown: 'format' },
]) {
  assert.throws(() => parse(bad))
}
assert.throws(() => parseBackupPayload('not JSON'))
assert.throws(() => parseBackupPayload('{"data":{"accounts":[{"_id":"safe","__proto__":{"foo":"bar"}}]}}'))
assert.deepEqual(parse({ version: 3, data: { accounts: [], profile: { billingStatus: 'untrusted' } } }).normalized, { accounts: [] })

console.log('Backup v1–v4 round-trip and safe restore planning checks passed')
