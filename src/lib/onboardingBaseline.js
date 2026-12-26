import { getCurrentBalance, getLiquidBalance } from './finance'

const LIQUID_TYPES = new Set(['Cash', 'Bank', 'E-wallet'])

function readMoney(value) {
  const raw = String(value ?? '').trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null
  const number = Number(raw)
  return Number.isFinite(number) ? number : null
}

function nextMonthlyDate(referenceDate, due) {
  let [year, month] = referenceDate.split('-').map(Number)
  const makeDate = () => `${year}-${String(month).padStart(2, '0')}-${String(Math.min(due, new Date(year, month, 0).getDate())).padStart(2, '0')}`
  if (makeDate() < referenceDate) {
    month += 1
    if (month > 12) { year += 1; month = 1 }
  }
  return makeDate()
}

// The setup wizard only accepts monthly pay/due days. Recurring income uses
// `recur`, whereas the bills collection uses `freq` to schedule expenses.
// The same normalized records drive the review and the Firestore seed payload.
export function buildOnboardingBaseline(accounts = [], bills = [], referenceDate) {
  const accountErrors = {}
  const billErrors = {}
  const formattedAccounts = []
  const formattedBills = []
  const formattedIncome = []

  for (const row of accounts) {
    const errors = {}
    const name = String(row.name ?? '').trim()
    const amount = readMoney(row.balance)
    if (!name) errors.name = 'Enter an account name.'
    if (amount === null || (row.type === 'Credit Card' && amount < 0)) errors.balance = row.type === 'Credit Card'
      ? 'Enter a non-negative amount owed (including 0).'
      : 'Enter a valid starting balance (including 0 or a negative balance).'
    if (Object.keys(errors).length) {
      accountErrors[row.id] = errors
      continue
    }
    formattedAccounts.push({
      _id: row.id, name, type: row.type, color: row.color,
      // Credit card balances are signed liabilities in the account ledger.
      balance: row.type === 'Credit Card' ? -Math.abs(amount) || 0 : amount,
    })
  }

  for (const row of bills) {
    const errors = {}
    const desc = String(row.desc ?? '').trim()
    const amount = readMoney(row.amount)
    const due = Number(row.due)
    const recur = row.recur || 'monthly'
    if (!desc) errors.desc = 'Enter a description.'
    if (amount === null || amount <= 0) errors.amount = 'Enter an amount greater than zero.'
    if (!String(row.due ?? '').trim() || !Number.isInteger(due) || due < 1 || due > 31) errors.due = 'Choose a day from 1 to 31.'
    if (recur !== 'monthly') errors.recur = 'Setup supports monthly recurring entries only. Add other schedules after setup.'
    if (Object.keys(errors).length) {
      billErrors[row.id] = errors
      continue
    }
    if (row.type === 'income') {
      const date = nextMonthlyDate(referenceDate, due)
      formattedIncome.push({
        _id: row.id, desc, amount, date, startDate: date,
        recur: 'monthly', type: 'income', active: true,
        isRecurringTemplate: true, paymentStatus: 'unpaid', accountBalanceLinked: false,
      })
    } else {
      formattedBills.push({
        _id: row.id, name: desc, desc, amount, due, freq: 'monthly',
        type: 'expense', cat: row.cat || 'General',
      })
    }
  }

  return {
    accountErrors,
    billErrors,
    accounts: formattedAccounts,
    bills: formattedBills,
    income: formattedIncome,
    liquidAccountCount: formattedAccounts.filter(row => LIQUID_TYPES.has(row.type)).length,
    startingLiquidity: getLiquidBalance(formattedAccounts),
    openingNetWorth: getCurrentBalance(formattedAccounts),
    monthlyExpenses: formattedBills.reduce((sum, row) => sum + row.amount, 0),
    monthlyIncome: formattedIncome.reduce((sum, row) => sum + row.amount, 0),
  }
}
