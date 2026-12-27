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
const prepare = normalized => prepareBackupRestore(normalized, col => `legacy-${col}`, { uid: 'fixture' })
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const portable = {
  currency: 'USD',
  dailyBalanceOverrides: { '2026-12-15': 120, '2026-12-16': 0 },
  monthStartBalances: { '2026-12': 100 },
  notificationPrefs: { bills: false },
  cryptoPrices: { TEST: { php: 20, usd: 2, updatedAt: 1, source: 'manual' } },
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
  income: [{ _id: 'date-row', amount: 1, createdAt: new FakeTimestamp(), updatedAt: new Date(43), removed: undefined }],
}, { cryptoPrices: { TEST: { updatedAt: new FakeTimestamp() } } })
assert.deepEqual(parse(dateBackup).normalized, {
  income: [{ _id: 'date-row', amount: 1, createdAt: 42, updatedAt: 43 }],
  profile: { cryptoPrices: { TEST: { updatedAt: 42 } } },
})
assert.equal(parse({ version: 3, data: { accounts: [{ _id: 'time', balance: 0, createdAt: { seconds: 3, nanoseconds: 4_000_000 } }] } }).normalized.accounts[0].createdAt, 3004)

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

// Valid current and legacy schema variants remain portable.
const validRecords = {
  accounts: [{ _id: 'card1', name: 'Card', type: 'Credit Card', balance: -25, statementDate: '5', dueDate: '20' }],
  income: [{ _id: 'in', name: 'Reconcile', amount: 4, date: '2026-12-01', accountId: 'card1', accountBalanceLinked: true }],
  expenses: [{ _id: 'out', desc: '', amount: 0, date: '2026-12-01', type: 'expense', paymentStatus: 'unpaid' }],
  transfers: [{ _id: 'buy', type: 'crypto_buy', amount: 5, fromAccountId: 'card1', toAccountId: 'crypto:btc', tokens: 0.001 }],
  bills: [{ _id: 'bill', name: 'Phone', type: 'expense', freq: 'monthly', due: 1, amount: 10, paidPeriods: { '2026-12': true } }],
  goals: [{ _id: 'goal', name: 'Rainy day', target: 100, current: 30, pocketBalance: 10 }],
  debts: [{ _id: 'debt', name: 'Loan', type: 'Loan', balance: 40, interestRate: 0 }],
  budgets: [{ _id: 'budget', cat: 'Food', limit: 100 }],
  portfolioHoldings: [{ _id: 'coin', symbol: 'BTC', quantity: 0, buyPrice: 0, currency: 'USD' }],
  calendarEvents: [{ _id: 'event', title: 'Reminder', date: '2026-12-01' }],
  balanceOverrideLog: [
    { _id: 'signed', action: 'set', dateKey: '2026-12-01', amount: -25 },
    { _id: 'clear', action: 'clear', dateKey: '2026-12-02', amount: 0 },
    { _id: 'legacy-audit', accountId: 'card1', previousBalance: 0, nextBalance: -25, difference: -25, date: '2026-12-01' },
  ],
  receipts: [{ _id: 'receipt', imagePath: 'users/fixture/receipts/kept.png', cleanedImagePath: 'users/other/receipts/foreign.png', imageUrl: 'https://example.invalid/token' }],
}
const normalizedValid = parse({ version: 4, data: validRecords }).normalized
assert.equal(normalizedValid.accounts[0].balance, -25)
assert.equal(normalizedValid.balanceOverrideLog[0].amount, -25)
assert.equal(normalizedValid.balanceOverrideLog[1].amount, 0)
assert.equal(normalizedValid.balanceOverrideLog[2].difference, -25)
const imported = prepare(normalizedValid)
assert.equal(imported.receipts[0].data.imagePath, 'users/fixture/receipts/kept.png')
assert.equal(imported.receipts[0].data.cleanedImagePath, undefined)
assert.equal(imported.receipts[0].data.imageUrl, undefined)
const legacyNumbers = parse({ version: 3, data: {
  accounts: [{ id: 'a', balance: '-4.25' }],
  income: [{ id: 'i', amount: '5.00', date: '2026-2-3', paymentStatus: 'PAID' }],
  portfolioHoldings: [{ id: 'h', qty: '0.5', buyPrice: '2.50' }],
} }).normalized
assert.equal(legacyNumbers.accounts[0].balance, -4.25)
assert.equal(legacyNumbers.income[0].amount, 5)
assert.equal(legacyNumbers.income[0].date, '2026-02-03')
assert.equal(legacyNumbers.income[0].paymentStatus, 'paid')
assert.equal(legacyNumbers.portfolioHoldings[0].quantity, 0.5)
for (const [col, row] of [
  ['accounts', { name: { __fake: true }, balance: 1 }],
  ['accounts', { balance: '12' }],
  ['accounts', { balance: 1, type: 'administrator' }],
  ['income', { amount: -1 }],
  ['expenses', { amount: 1, date: '2026-02-31' }],
  ['expenses', { amount: 1, accountBalanceApplied: 'true' }],
  ['expenses', { amount: 1, accountId: 'nested/id' }],
  ['expenses', { amount: 1, type: 'income' }],
  ['transfers', { amount: 3, type: 'admin' }],
  ['goals', { target: 10, current: 2, pocketBalance: 5 }],
  ['debts', { balance: 100, interestRate: -5 }],
  ['bills', { amount: 1, due: 32 }],
  ['bills', { amount: 1, paidPeriods: { '2026-12': { expenseId: 'bad/path' } } }],
  ['budgets', { limit: -5 }],
  ['portfolioHoldings', { quantity: '0.5' }],
  ['calendarEvents', { title: [] }],
  ['balanceOverrideLog', { amount: 1, dateKey: 'not-a-date' }],
]) {
  assert.throws(() => parse({ version: 4, data: { [col]: [{ _id: 'test', ...row }] } }), /Invalid/)
}
assert.throws(() => parse({ version: 4, data: { profile: { dailyBalanceOverrides: { '2026-02-31': 5 } } } }))
assert.throws(() => parse({ version: 4, data: { profile: { notificationPrefs: { bills: 'yes' } } } }))
assert.throws(() => parse({ version: 3, data: { expenses: [{ amount: '0x11' }] } }))
assert.throws(() => parse({ version: 4, data: { accounts: [{ _id: 'a\\b', balance: 1 }] } }))
assert.throws(() => parse({ version: 4, data: { accounts: [{ _id: 'a\u0001b', balance: 1 }] } }))
assert.throws(() => parse({ version: 4, data: { balanceOverrideLog: [{ _id: 'bad', accountId: 'card1', previousBalance: 0, nextBalance: -1, difference: 'bad', date: '2026-12-01' }] } }))
assert.deepEqual(parse({ version: 4, data: { receipts: [{ _id:'r', imagePath: 'gs://bucket/users/fixture/receipts/r', cleanedImagePath:'users/fixture/receipts/../other', downloadUrl:'https://example.invalid/download' }] } }).normalized.receipts, [{ _id:'r' }])
console.log('Backup v1–v4 round-trip, semantic validation, and safe restore planning checks passed')

// Multiple linked debt payments in a period retain precise reversal linkage.
const debtMarker = { date:'2026-12-01', amount:30, transferId:'pay2', linkedPayments:[{date:'2026-12-01',amount:20,transferId:'pay1'},{date:'2026-12-01',amount:30,transferId:'pay2'}], legacyMarker:true }
const debtFixture = { _id:'debt', balance:50, paidPeriods:{'2026-12':debtMarker} }
assert.deepEqual(parse(buildBackupPayload({debts:[debtFixture]}, {})).normalized.debts,[debtFixture])
assert.throws(() => parse({version:4,data:{debts:[{...debtFixture,paidPeriods:{'2026-12':{...debtMarker,linkedPayments:[...debtMarker.linkedPayments,debtMarker.linkedPayments[1]]}}}]}}), /linkedPayments/)
