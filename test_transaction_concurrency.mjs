import { build } from 'esbuild'

// Mock only Firebase I/O: bundle the real transaction API, financial delta logic,
// and legacy state helpers. No Firebase project or credentials are accessed.
const firestoreMock = `
  const rows = new Map()
  export function seed(path, data) { rows.set(path, structuredClone(data)) }
  export function read(path) { return structuredClone(rows.get(path)) }
  export function clear() { rows.clear() }
  const pathParts = args => args.filter(x => x != null).map(x => x.path || x).join('/')
  export const doc = (...args) => { const path = pathParts(args); return { path, id: path.split('/').at(-1) } }
  export const collection = doc
  export class FieldPath { constructor(...parts) { this.parts = parts } }
  const DELETE = Symbol('deleteField')
  export const deleteField = () => DELETE
  export async function runTransaction(_db, callback) {
    const writes = []
    let wrote = false
    const tx = {
      async get(ref) {
        if (wrote) throw new Error('Read after write')
        const value = read(ref.path)
        return { id: ref.path.split('/').at(-1), exists: () => value !== undefined, data: () => value }
      },
      update(ref, dataOrPath, value) {
        wrote = true
        writes.push(() => {
          if (!rows.has(ref.path)) throw new Error('Missing document')
          const current = rows.get(ref.path)
          if (dataOrPath instanceof FieldPath) {
            if (value === DELETE) delete current[dataOrPath.parts[0]]
            else current[dataOrPath.parts[0]] = value
          } else Object.assign(current, structuredClone(dataOrPath))
        })
      },
      set(ref, data) {
        wrote = true
        writes.push(() => rows.set(ref.path, structuredClone(data)))
      },
      delete(ref) {
        wrote = true
        writes.push(() => rows.delete(ref.path))
      },
    }
    const result = await callback(tx)
    for (const write of writes) write()
    return result
  }
  export const addDoc = () => { throw new Error('Unexpected Firebase call') }
  export const deleteDoc = addDoc
  export const updateDoc = addDoc
  export const setDoc = addDoc
  export const query = addDoc
  export const orderBy = addDoc
  export const onSnapshot = addDoc
  export const getDoc = addDoc
  export const getDocs = async ref => ({ docs: [...rows.keys()].filter(path => path.startsWith(ref.path + "/")).map(path => ({ id: path.split("/").at(-1), data: () => read(path) })) })
  export const writeBatch = addDoc
  export const increment = addDoc
`
const testSource = `
  import assert from 'node:assert/strict'
  import { seed, read, clear } from 'firebase/firestore'
  import { fsAddTransaction, fsUpdateTransaction, fsDeleteTransaction, fsUndoBillPayment, fsMarkBillPaid } from './src/lib/api/transactions.js'

  import { fsTransferAccounts, fsDeleteTransfer, fsRecordLedgerDebtPayment } from './src/lib/api/accounts.js'
  import { fsTransferGoal, fsUpdateSavingsGoal, fsDeleteSavingsGoal, fsCreateSavingsGoal } from './src/lib/api/goalPockets.js'
  const base = 'users/mock-user'
  const accountPath = id => base + '/accounts/' + id
  const expensePath = id => base + '/expenses/' + id
  const billPath = id => base + '/bills/' + id
  const stale = {
    _id: 'expense1', type: 'expense', amount: 100, date: '2000-01-01',
    accountId: 'a', accountBalanceLinked: true, accountBalanceApplied: true, paymentStatus: 'paid',
  }
  const setup = (record = stale) => {
    clear()
    seed(accountPath('a'), { type: 'Cash', balance: 900 })
    seed(accountPath('b'), { type: 'Cash', balance: 500 })
    seed(expensePath('expense1'), record)
  }
  setup()
  // Two stale editors submit different updates. Only final expense amount is reflected.
  await fsUpdateTransaction('mock-user', 'expenses', stale, { amount: 150 })
  assert.equal(read(accountPath('a')).balance, 850)
  await fsUpdateTransaction('mock-user', 'expenses', stale, { amount: 200 })
  assert.equal(read(accountPath('a')).balance, 800)
  assert.equal(read(expensePath('expense1')).amount, 200)
  await fsDeleteTransaction('mock-user', 'expenses', stale)
  assert.equal(read(accountPath('a')).balance, 1000)
  await fsDeleteTransaction('mock-user', 'expenses', stale)
  assert.equal(read(accountPath('a')).balance, 1000)
  await assert.rejects(() => fsUpdateTransaction('mock-user', 'expenses', stale, { amount: 300 }), /no longer exists/)

  setup()
  await fsUpdateTransaction('mock-user', 'expenses', stale, { accountId: 'b', amount: 120 })
  assert.equal(read(accountPath('a')).balance, 1000)
  assert.equal(read(accountPath('b')).balance, 380)
  await fsUpdateTransaction('mock-user', 'expenses', stale, { accountId: 'missing' })
  assert.equal(read(accountPath('b')).balance, 500)
  assert.equal(read(expensePath('expense1')).accountBalanceApplied, false)

  setup()
  await fsUpdateTransaction('mock-user', 'expenses', stale, { paymentStatus: 'unpaid' })
  assert.equal(read(accountPath('a')).balance, 1000)
  await fsDeleteTransaction('mock-user', 'expenses', stale)
  assert.equal(read(accountPath('a')).balance, 1000)

  // Legacy records without type/applied fields retain existing inference.
  const legacy = { ...stale }
  delete legacy.accountBalanceApplied
  delete legacy.type
  setup(legacy)
  await fsUpdateTransaction('mock-user', 'expenses', stale, { amount: 125 })
  assert.equal(read(accountPath('a')).balance, 875)

  // Bill removal follows the stored transaction relationship, not caller metadata.
  setup({ ...stale, billId: 'bill1', billPeriodKey: 'monthly_2000-01-01' })
  const period1 = 'monthly_2000-01-01'
  const period2 = 'monthly_2000-02-01'
  seed(billPath('bill1'), {
    paid: true, lastPaidPeriod: period2, lastPaidExpenseId: 'expense2', paidAt: 2,
    paidPeriods: {
      [period1]: { expenseId: 'expense1', paidAt: 1 },
      [period2]: { expenseId: 'expense2', paidAt: 2 },
    },
  })
  await fsDeleteTransaction('mock-user', 'expenses', stale)
  assert.equal(read(billPath('bill1')).paidPeriods[period1], undefined)
  assert.equal(read(billPath('bill1')).paidPeriods[period2].expenseId, 'expense2')
  assert.equal(read(billPath('bill1')).lastPaidExpenseId, 'expense2')

  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  seed(billPath('bill1'), {
    paid: true, lastPaidPeriod: period1, lastPaidExpenseId: 'replacement', paidAt: 3,
    paidPeriods: { [period1]: { expenseId: 'replacement', paidAt: 3 } },
  })
  await fsDeleteTransaction('mock-user', 'expenses', stale)
  assert.equal(read(billPath('bill1')).paidPeriods[period1].expenseId, 'replacement')

  setup({ ...stale, billId: 'bill1', billPeriodKey: period2 })
  seed(billPath('bill1'), {
    paid: true, lastPaidPeriod: period2, lastPaidExpenseId: 'expense1', paidAt: 2,
    paidPeriods: { [period1]: { expenseId: 'older', paidAt: 1 } },
    ['paidPeriods.' + period2]: { expenseId: 'expense1', paidAt: 2 },
  })
  await fsDeleteTransaction('mock-user', 'expenses', stale)
  const remaining = read(billPath('bill1'))
  assert.equal(remaining['paidPeriods.' + period2], undefined)
  assert.equal(remaining.lastPaidPeriod, period1)
  assert.equal(remaining.lastPaidExpenseId, 'older')
  assert.equal(remaining.paidAt, 1)
  // Bills-page undo clears the linked record and its balance once, while keeping
  // other paid periods intact. A stale renewed payment must not be undone.
  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  const billBeforeUndo = {
    _id: 'bill1', paid: true, lastPaidPeriod: period2, lastPaidExpenseId: 'expense2', paidAt: 2,
    paidPeriods: {
      [period1]: { expenseId: 'expense1', paidAt: 1 },
      [period2]: { expenseId: 'expense2', paidAt: 2 },
    },
  }
  seed(billPath('bill1'), billBeforeUndo)
  assert.equal(await fsUndoBillPayment('mock-user', billBeforeUndo, period1), true)
  assert.equal(read(expensePath('expense1')), undefined)
  assert.equal(read(accountPath('a')).balance, 1000)
  assert.equal(read(billPath('bill1')).lastPaidExpenseId, 'expense2')
  assert.equal(await fsUndoBillPayment('mock-user', billBeforeUndo, period1), false)
  assert.equal(read(accountPath('a')).balance, 1000)

  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  const renewedBill = structuredClone(billBeforeUndo)
  renewedBill.paidPeriods[period1].paidAt = 3
  seed(billPath('bill1'), renewedBill)
  await assert.rejects(() => fsUndoBillPayment('mock-user', billBeforeUndo, period1), /Bill payment changed/)
  assert.equal(read(expensePath('expense1')).amount, 100)
  assert.equal(read(accountPath('a')).balance, 900)

  // A no-expense settlement cannot be cleared by deleting an older linked expense.
  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  const skipBill = {
    _id: 'bill1', paid: true, lastPaidPeriod: period1, lastPaidExpenseId: '', paidAt: 3,
    paidPeriods: { [period1]: { expenseId: '', paidAt: 3 } },
  }
  seed(billPath('bill1'), skipBill)
  await fsDeleteTransaction('mock-user', 'expenses', stale)
  assert.equal(read(billPath('bill1')).paidPeriods[period1].paidAt, 3)
  assert.equal(await fsUndoBillPayment('mock-user', skipBill, period1), true)
  assert.equal(read(billPath('bill1')).paidPeriods[period1], undefined)
  assert.equal(read(billPath('bill1')).paid, false)
  assert.equal(read(accountPath('a')).balance, 1000)
  // Canonical UI period and legacy month key identify the same linked expense.
  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  const monthAlias = '2000-01'
  const legacyMonthBill = {
    _id: 'bill1', paid: true, lastPaidPeriod: monthAlias, lastPaidExpenseId: 'expense1', paidAt: 1,
    paidPeriods: { [monthAlias]: { expenseId: 'expense1', paidAt: 1 } },
  }
  seed(billPath('bill1'), legacyMonthBill)
  assert.equal(await fsUndoBillPayment('mock-user', legacyMonthBill, period1), true)
  assert.equal(read(billPath('bill1')).paidPeriods[monthAlias], undefined)
  assert.equal(read(expensePath('expense1')), undefined)
  assert.equal(read(accountPath('a')).balance, 1000)

  // Both nested and flattened aliases are removed, but later periods remain.
  setup({ ...stale, billId: 'bill1', billPeriodKey: monthAlias })
  const duplicateAliasBill = {
    _id: 'bill1', paid: true, lastPaidPeriod: period2, lastPaidExpenseId: 'later', paidAt: 2,
    paidPeriods: { [period1]: { expenseId: 'expense1', paidAt: 1 }, [period2]: { expenseId: 'later', paidAt: 2 } },
    ['paidPeriods.' + monthAlias]: { expenseId: 'expense1', paidAt: 1 },
  }
  seed(billPath('bill1'), duplicateAliasBill)
  assert.equal(await fsUndoBillPayment('mock-user', duplicateAliasBill, period1), true)
  assert.equal(read(billPath('bill1')).paidPeriods[period1], undefined)
  assert.equal(read(billPath('bill1'))['paidPeriods.' + monthAlias], undefined)
  assert.equal(read(billPath('bill1')).paidPeriods[period2].expenseId, 'later')
  assert.equal(read(accountPath('a')).balance, 1000)

  // Legacy arbitrary key discovered by its payment date, not key name.
  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  const datedAliasBill = {
    _id: 'bill1', lastPaidPeriod: 'legacy-record', paidAt: 1, lastPaidExpenseId: 'expense1',
    paidPeriods: { 'legacy-record': { expenseId: 'expense1', date: '2000-01-05', paidAt: 1 } },
  }
  seed(billPath('bill1'), datedAliasBill)
  assert.equal(await fsUndoBillPayment('mock-user', datedAliasBill, period1), true)
  assert.equal(read(billPath('bill1')).paidPeriods['legacy-record'], undefined)

  // Conflicting legacy aliases cannot orphan the expense or alter balance.
  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  const conflictingBill = {
    _id: 'bill1',
    paidPeriods: {
      [period1]: { expenseId: 'expense1', paidAt: 1 },
      [monthAlias]: { expenseId: 'someone-else', paidAt: 2 },
    },
  }
  seed(billPath('bill1'), conflictingBill)
  await assert.rejects(() => fsUndoBillPayment('mock-user', conflictingBill, period1), /Bill payment changed/)
  await assert.rejects(() => fsDeleteTransaction('mock-user', 'expenses', stale), /settlement is ambiguous/)
  assert.equal(read(expensePath('expense1')).amount, 100)
  assert.equal(read(accountPath('a')).balance, 900)

  setup({ ...stale, billId: 'bill1', billPeriodKey: period1 })
  const unrelatedIdentityBill = {
    _id: 'bill1',
    paidPeriods: { [period1]: { expenseId: 'expense1' }, [monthAlias]: { paidAt: 1 } },
  }
  seed(billPath('bill1'), unrelatedIdentityBill)
  await assert.rejects(() => fsUndoBillPayment('mock-user', unrelatedIdentityBill, period1), /Bill payment changed/)

  // Stable-ID writes validate missing accounts even when no balance should apply.
  setup()
  const missing = { ...stale, accountId: 'missing', paymentStatus: 'unpaid', accountBalanceApplied: false }
  await assert.rejects(() => fsAddTransaction('mock-user', 'expenses', missing, [], 'new1'), /Selected account no longer exists/)
  await assert.rejects(() => fsAddTransaction('mock-user', 'expenses', { ...missing, paymentStatus: 'paid', date: '2099-01-01' }, [], 'new2'), /Selected account no longer exists/)
  await assert.rejects(() => fsAddTransaction('mock-user', 'expenses', { ...missing, accountBalanceLinked: false }, [], 'new3'), /Selected account no longer exists/)
  assert.equal(read(expensePath('new1')), undefined)
  assert.equal(read(expensePath('new2')), undefined)
  assert.equal(read(expensePath('new3')), undefined)
  // An existing stable ID remains an idempotent success, even if account removed.
  seed(expensePath('existing'), missing)
  await fsAddTransaction('mock-user', 'expenses', missing, [], 'existing')
  assert.equal(read(expensePath('existing')).amount, 100)
  await fsAddTransaction('mock-user', 'expenses', { ...missing, accountId: 'b' }, [], 'new4')
  assert.equal(read(expensePath('new4')).accountBalanceApplied, false)
  assert.equal(read(accountPath('b')).balance, 500)
  // Mark paid without an expense to verify Sunday remains 0 in the persisted bill.
  setup()
  const weeklySunday = { _id: 'sunday', name: 'Weekly Sunday', amount: 25, freq: 'weekly', due: 0 }
  seed(billPath('sunday'), weeklySunday)
  const sundayPayment = await fsMarkBillPaid('mock-user', weeklySunday, { skipExpense: true, date: '2026-12-27', periodReferenceDate: '2026-12-27' })
  assert.equal(sundayPayment.period.key, 'weekly_2026-12-27')
  assert.equal(read(billPath('sunday')).due, 0)
  assert.equal(read(billPath('sunday')).freq, 'weekly')
  const invalidWeekday = { ...weeklySunday, _id: 'invalid-weekday', due: 15 }
  seed(billPath('invalid-weekday'), invalidWeekday)
  await assert.rejects(() => fsMarkBillPaid('mock-user', invalidWeekday, { skipExpense: true, date: '2026-12-27' }), /Invalid bill due weekday/)
  assert.deepEqual(read(billPath('invalid-weekday')), invalidWeekday)
  // Ledger-only bill choice and omitted fallback.
  setup()
  const linkedBill = { ...weeklySunday, _id: 'linked', accountId: 'a' }
  seed(billPath('linked'), linkedBill)
  const payment = await fsMarkBillPaid('mock-user', linkedBill, { amount: 25, date: '2000-01-02', periodReferenceDate: '2000-01-02', accountId: '' })
  assert.equal(read(expensePath(payment.transactionId)).accountId, '')
  assert.equal(read(accountPath('a')).balance, 900)
  const defaultBill = { ...linkedBill, _id: 'default' }
  seed(billPath('default'), defaultBill)
  const defaultPayment = await fsMarkBillPaid('mock-user', defaultBill, { amount: 25, date: '2000-01-09', periodReferenceDate: '2000-01-09' })
  assert.equal(read(expensePath(defaultPayment.transactionId)).accountId, 'a')
  assert.equal(read(accountPath('a')).balance, 875)
  await assert.rejects(() => fsMarkBillPaid('mock-user', defaultBill, { amount: 0 }), /greater than zero/)
  const transferPath = id => base + '/transfers/' + id
  const goalPath = id => base + '/goals/' + id
  const debtPath = id => base + '/debts/' + id
  setup()
  const tx = { operationId: 't1', fromAccountId: 'a', toAccountId: 'b', amount: 100, date: '2000-01-01' }
  await fsTransferAccounts('mock-user', tx)
  await fsTransferAccounts('mock-user', tx)
  assert.equal(read(accountPath('a')).balance, 800)
  assert.equal(read(accountPath('b')).balance, 600)
  await assert.rejects(() => fsTransferAccounts('mock-user', { ...tx, amount: 200 }), /does not match/)
  await fsDeleteTransfer('mock-user', { _id: 't1', amount: 999 })
  await fsDeleteTransfer('mock-user', { _id: 't1', amount: 999 })
  assert.equal(read(accountPath('a')).balance, 900)
  assert.equal(read(accountPath('b')).balance, 500)
  await assert.rejects(() => fsTransferAccounts('mock-user', { ...tx, operationId: 'missing', toAccountId: 'x' }), /no longer exists/)
  assert.equal(read(transferPath('missing')), undefined)
  seed(goalPath('g'), { name: 'Goal', target: 200, current: 0, pocketBalance: 0 })
  const deposit = { operationId: 'g1', goalId: 'g', accountId: 'a', amount: 150, direction: 'in', date: '2000-01-01' }
  await fsTransferGoal('mock-user', deposit)
  await fsTransferGoal('mock-user', deposit)
  assert.equal(read(goalPath('g')).pocketBalance, 150)
  assert.equal(read(accountPath('a')).balance, 750)
  await assert.rejects(() => fsTransferGoal('mock-user', { ...deposit, operationId: 'g2' }), /exceeds/)
  await assert.rejects(() => fsUpdateSavingsGoal('mock-user', 'g', { current: 0 }, 0), /changed/)
  await assert.rejects(() => fsDeleteSavingsGoal('mock-user', 'g'), /money out/)
  await fsTransferGoal('mock-user', { ...deposit, operationId: 'g3', direction: 'out', amount: 100 })
  await assert.rejects(() => fsDeleteTransfer('mock-user', { _id: 'g1' }), /later savings transfers/)
  await fsDeleteTransfer('mock-user', { _id: 'g3' })
  await fsDeleteTransfer('mock-user', { _id: 'g1' })
  await fsDeleteTransfer('mock-user', { _id: 'g1' })
  assert.equal(read(goalPath('g')).pocketBalance, 0)
  assert.equal(read(accountPath('a')).balance, 900)
  await fsDeleteSavingsGoal('mock-user', 'g')
  assert.equal(read(goalPath('g')), undefined)
  const createGoal = { name: 'Stable goal', target: 50, current: 0, accountId: '' }
  await fsCreateSavingsGoal('mock-user', createGoal, 'stable-goal')
  await fsCreateSavingsGoal('mock-user', createGoal, 'stable-goal')
  assert.equal(read(goalPath('stable-goal')).pocketBalance, 0)
  seed(debtPath('ledger'), { balance: 200 })
  const ledgerPayment = { amount: 40, date: '2000-01-01', periodKey: '2000-01', operationId: 'ledger-payment', expectedBalance: 200 }
  await fsRecordLedgerDebtPayment('mock-user', 'ledger', ledgerPayment)
  await fsRecordLedgerDebtPayment('mock-user', 'ledger', ledgerPayment)
  assert.equal(read(debtPath('ledger')).balance, 160)
  await assert.rejects(() => fsRecordLedgerDebtPayment('mock-user', 'ledger', { ...ledgerPayment, operationId: 'other-attempt' }), /balance changed/)
  seed(debtPath('d'), { accountId: 'b', balance: 200, paidPeriods: { older: { amount: 1 } } })
  const debtPayment = { ...tx, operationId: 'dp', source: 'debt-payment', debtPayment: { debtId: 'd', periodKey: '2000-01' } }
  await fsTransferAccounts('mock-user', debtPayment)
  await fsTransferAccounts('mock-user', debtPayment)
  assert.equal(read(debtPath('d')).balance, 100)
  assert.equal(read(debtPath('d')).paidPeriods['2000-01'].transferId, 'dp')
  // Two legitimate partial payments in one period retain independent markers.
  const second = { ...debtPayment, operationId: 'dp2', amount: 50 }
  await fsTransferAccounts('mock-user', second)
  await fsTransferAccounts('mock-user', second)
  assert.equal(read(debtPath('d')).balance, 50)
  assert.equal(read(debtPath('d')).paidPeriods['2000-01'].linkedPayments.length, 2)
  await fsDeleteTransfer('mock-user', { _id: 'dp2' })
  assert.equal(read(debtPath('d')).balance, 100)
  assert.equal(read(debtPath('d')).paidPeriods['2000-01'].transferId, 'dp')
  await fsDeleteTransfer('mock-user', { _id: 'dp2' })
  assert.equal(read(debtPath('d')).balance, 100)
  await fsDeleteTransfer('mock-user', { _id: 'dp' })
  assert.equal(read(debtPath('d')).balance, 200)
  assert.equal(read(debtPath('d')).paidPeriods['2000-01'], undefined)
  assert.equal(read(debtPath('d')).paidPeriods.older.amount, 1)
  // Preserve pre-existing legacy period marker, and don't mutate ambiguous legacy transfer.
  seed(debtPath('d'), { accountId: 'b', balance: 200, paidPeriods: { '2000-01': { amount: 5, date: '2000-01-01' } } })
  await fsTransferAccounts('mock-user', { ...debtPayment, operationId: 'dp3' })
  await fsDeleteTransfer('mock-user', { _id: 'dp3' })
  assert.deepEqual(read(debtPath('d')).paidPeriods['2000-01'], { amount: 5, date: '2000-01-01' })
  // Removing the older linked payment preserves the newer one.
  await fsTransferAccounts('mock-user', { ...debtPayment, operationId: 'dp4' })
  await fsTransferAccounts('mock-user', { ...second, operationId: 'dp5' })
  await fsDeleteTransfer('mock-user', { _id: 'dp4' })
  assert.equal(read(debtPath('d')).paidPeriods['2000-01'].transferId, 'dp5')
  await fsDeleteTransfer('mock-user', { _id: 'dp5' })
  assert.deepEqual(read(debtPath('d')).paidPeriods['2000-01'], { amount: 5, date: '2000-01-01' })
  seed(transferPath('legacy-debt'), { type: 'transfer', source: 'debt-payment', amount: 100, fromAccountId:'a', toAccountId:'b' })
  await assert.rejects(() => fsDeleteTransfer('mock-user', { _id: 'legacy-debt' }), /older debt payment/)
  assert.equal(read(accountPath('a')).balance, 900)
  assert.equal(read(transferPath('legacy-debt')).amount, 100)
  seed(transferPath('crypto'), { type: 'crypto_buy', amount: 100, fromAccountId: 'a', toAccountId: 'crypto:btc' })
  await assert.rejects(() => fsDeleteTransfer('mock-user', { _id: 'crypto' }), /Crypto transfers cannot be safely reversed/)
  assert.equal(read(accountPath('a')).balance, 900)
  assert.equal(read(transferPath('crypto')).amount, 100)
  console.log('Transaction concurrency, legacy bill undo, Sunday payments, and account guards passed (mock Firebase; no live data).')
`
const result = await build({
  stdin: { contents: testSource, resolveDir: process.cwd(), sourcefile: 'mock-transaction-concurrency-entry.js' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  plugins: [{
    name: 'firebase-mock',
    setup(builder) {
      builder.onResolve({ filter: /^firebase\/(firestore|storage)$/ }, args => ({ path: args.path, namespace: 'mock' }))
      builder.onResolve({ filter: /^(\.\.\/|\.\/)firebase$/ }, args => ({ path: 'app-firebase', namespace: 'mock' }))
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({
        loader: 'js',
        contents: args.path === 'firebase/firestore' ? firestoreMock
          : args.path === 'firebase/storage' ? 'export const deleteObject = () => {}; export const list = () => {}; export const ref = () => {}; export const uploadBytes = () => {}'
          : 'export const db = null; export const storage = null; export const auth = null;',
      }))
    },
  }],
})
await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
