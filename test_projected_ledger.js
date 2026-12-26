import assert from 'node:assert/strict'
import { getProjectedLedger } from './src/lib/projectedLedger.js'
import { getBuhayTotalAssets, getCalendarCashBalance } from './src/lib/finance.js'
import { getBillDueDate, getBillOccurrencesForMonth, getBillPeriodInfo, getBillPeriodKey, getVirtualBills, parseBillDueDay } from './src/lib/bills.js'
import { getRecurringDates } from './src/lib/recurrence.js'

const sourceExpense = {
  _id: 'expense-source',
  desc: 'Groceries',
  amount: 100,
  cat: 'Food',
  date: '2026-11-05',
  recur: 'monthly',
  accountId: 'cash',
}

const scheduledExpense = {
  _id: 'expense-schedule',
  desc: 'Streaming',
  amount: 150,
  date: '2026-11-08',
  recur: 'monthly',
  cat: '',
  subcat: '',
  isBill: false,
  accountId: 'cash',
}

const bill = {
  _id: 'water-bill',
  name: 'Water',
  amount: 200,
  cat: 'Bills',
  due: 10,
  freq: 'monthly',
  accountId: 'cash',
}

const baseData = {
  accounts: [{ _id: 'cash', name: 'Cash', type: 'Cash', balance: 1000 }],
  income: [{ _id: 'income-source', desc: 'Salary', amount: 500, date: '2026-11-01', recur: 'monthly', accountId: 'cash' }],
  expenses: [sourceExpense, scheduledExpense],
  transfers: [],
  bills: [bill],
}

const liveCashBalance = getCalendarCashBalance({
  targetDate: '2026-11-19',
  todayDate: '2026-11-19',
  accounts: [{ _id: 'cash', type: 'Bank', balance: 373000 }],
  income: [{ _id: 'today-income', amount: 3000, date: '2026-11-19', accountId: 'cash' }],
  expenses: [{ _id: 'today-expense', amount: 3125.67, date: '2026-11-19', accountId: 'cash' }],
  forecastMap: { '2026-11-19': { runningBalance: 360800 } },
})

assert.equal(liveCashBalance, 373000)

const projected = getProjectedLedger({
  data: baseData,
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  anchorDate: '2026-11-19',
})

assert.equal(projected.summary.projectedCount, 4)
assert.equal(projected.entries.filter(entry => entry.occurrenceIdentity?.startsWith('bill:')).length, 1)
assert.equal(projected.entries.filter(entry => entry.occurrenceIdentity?.startsWith('schedule:expense-schedule')).length, 1)
assert.equal(projected.daily['2026-12-10'].closingBalance, 1050)
assert.equal(projected.daily['2026-12-31'].closingBalance, 1050)

const scheduledIncome = getProjectedLedger({
  data: {
    accounts: [{ _id: 'cash', type: 'Bank', balance: 1000 }],
    income: [{
      _id: 'salary-template',
      desc: 'Salary',
      amount: 200,
      date: '2026-12-05',
      recur: 'monthly',
      isRecurringTemplate: true,
      accountId: 'cash',
    }],
    expenses: [],
    bills: [],
    transfers: [],
  },
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  anchorDate: '2026-11-30',
})
assert.equal(scheduledIncome.entries.filter(entry => entry.occurrenceIdentity === 'schedule:salary-template:2026-12-05').length, 1)
assert.equal(scheduledIncome.daily['2026-12-05'].closingBalance, 1200)

const futureManualTransaction = getProjectedLedger({
  data: {
    accounts: [{ _id: 'cash', type: 'Bank', balance: 1000 }],
    income: [{ _id: 'planned-income', amount: 100, date: '2026-12-02', accountId: 'cash', paymentStatus: 'paid' }],
    expenses: [],
    bills: [],
    transfers: [],
  },
  startDate: '2026-12-01',
  endDate: '2026-12-03',
  anchorDate: '2026-12-01',
})
assert.equal(futureManualTransaction.entries[0].status, 'projected')
assert.equal(futureManualTransaction.daily['2026-12-02'].closingBalance, 1100)

const unpaidBill = {
  ...bill,
  due: 10,
}
const unpaidBillLedger = getProjectedLedger({
  data: {
    ...baseData,
    income: [],
    expenses: [{
      _id: 'unpaid-water',
      desc: 'Water',
      amount: 200,
      cat: 'Bills',
      date: '2026-12-10',
      billId: unpaidBill._id,
      billPeriodKey: getBillPeriodKey(unpaidBill, '2026-12-10'),
      accountId: 'cash',
      paymentStatus: 'unpaid',
    }],
    bills: [unpaidBill],
  },
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  anchorDate: '2026-12-01',
  startingBalance: 1000,
})
assert.equal(unpaidBillLedger.daily['2026-12-10'].closingBalance, 800)
assert.equal(unpaidBillLedger.entries.filter(entry => entry.occurrenceIdentity === `bill:${unpaidBill._id}:${getBillPeriodKey(unpaidBill, '2026-12-10')}`).length, 1)
assert.equal(unpaidBillLedger.summary.projectedNetCashflow, -200)

const sameDayUnpaid = getProjectedLedger({
  data: {
    accounts: [{ _id: 'cash', type: 'Bank', balance: 1000 }],
    income: [],
    expenses: [{ _id: 'same-day-unpaid', amount: 200, date: '2026-12-01', accountId: 'cash', paymentStatus: 'unpaid' }],
    bills: [],
    transfers: [],
  },
  startDate: '2026-12-01',
  endDate: '2026-12-01',
  anchorDate: '2026-12-01',
})
assert.equal(sameDayUnpaid.daily['2026-12-01'].closingBalance, 1000)
assert.equal(getBuhayTotalAssets([{ type: 'Bank', balance: 100 }], [], null, [{ balance: 100 }]), 100)
assert.equal(getBuhayTotalAssets([], [{ quantity: 1, currentPrice: 200, currency: 'PHP' }], null, [], 60), 200)
assert.equal(getBuhayTotalAssets([], [{ quantity: 1, currentPrice: 200, currency: 'USD' }], null, [], 60), 12000)

const paidBillData = {
  ...baseData,
  expenses: [
    sourceExpense,
    scheduledExpense,
    {
      _id: 'water-payment',
      desc: 'Water',
      amount: 200,
      cat: 'Bills',
      date: '2026-12-10',
      billId: 'water-bill',
      billPeriodKey: getBillPeriodKey(bill, '2026-12-10'),
      accountId: 'cash',
      paymentStatus: 'paid',
    },
  ],
}

const deduplicated = getProjectedLedger({
  data: paidBillData,
  startDate: '2026-12-01',
  endDate: '2026-12-31',
  anchorDate: '2026-11-19',
})

assert.equal(deduplicated.entries.filter(entry => entry.occurrenceIdentity?.startsWith('bill:')).length, 1)
assert.equal(deduplicated.entries.filter(entry => entry.date === '2026-12-10' && entry.type === 'expense').length, 1)

assert.deepEqual(
  getRecurringDates({ date: '2026-01-15', recur: 'quarterly' }, 2026, 3),
  ['2026-04-15'],
)
assert.deepEqual(
  getRecurringDates({ date: '2025-12-31', recur: 'yearly' }, 2026, 11),
  ['2026-12-31'],
)
assert.deepEqual(
  getRecurringDates({ date: '2026-01-15', recur: 'monthly', endDate: '2026-02-15' }, 2026, 2),
  [],
)
assert.deepEqual(
  getRecurringDates({ date: '2026-01-15', recur: 'monthly', paused: true }, 2026, 1),
  [],
)
assert.deepEqual(
  getBillOccurrencesForMonth({ _id: 'quarterly-bill', amount: 300, due: 10, dueMonth: 0, freq: 'quarterly' }, 2026, 3),
  ['2026-04-10'],
)

console.log('Projected ledger checks passed')

// Sunday is a valid weekly due day (numeric or legacy string), never Monday.
const sundayBill = { due: 0, freq: 'weekly' }
assert.equal(parseBillDueDay(0, 'weekly'), 0)
assert.equal(parseBillDueDay('0', 'bi-weekly'), 0)
assert.equal(parseBillDueDay('', 'weekly'), null)
assert.equal(parseBillDueDay(null, 'weekly'), null)
assert.equal(parseBillDueDay('7', 'weekly'), null)
assert.equal(parseBillDueDay(0, 'monthly'), null)
assert.equal(parseBillDueDay('31', 'monthly'), 31)
assert.equal(getBillDueDate(sundayBill, '2026-12-29'), '2026-12-27')
assert.equal(getBillPeriodKey(sundayBill, '2026-12-29'), 'weekly_2026-12-27')
assert.deepEqual(getBillOccurrencesForMonth(sundayBill, 2026, 11), ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'])
assert.deepEqual(getBillOccurrencesForMonth({ due: '0', freq: 'bi-weekly' }, 2026, 11), ['2026-12-06', '2026-12-20'])
assert.equal(getBillDueDate({ due: 31, freq: 'monthly' }, '2027-02-20'), '2027-02-28')
assert.deepEqual(getBillOccurrencesForMonth({ due: 15, freq: 'weekly' }, 2026, 11), [])
assert.equal(getBillDueDate({ due: 15, freq: 'weekly' }, '2026-12-29'), '')
assert.match(getBillPeriodInfo({ due: 15, freq: 'weekly' }, '2026-12-29').label, /review bill/)
const legacyWeekly = getVirtualBills({ expenses: [{ _id: 'weekly', desc: 'Legacy weekly bill', isBill: true, recur: 'weekly', date: '2026-12-27', amount: 20 }] })
assert.equal(legacyWeekly[0].due, 0)
console.log('Weekly Sunday and monthly due-day regression cases passed.')
