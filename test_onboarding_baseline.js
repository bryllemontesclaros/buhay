import assert from 'node:assert/strict'
import { buildOnboardingBaseline } from './src/lib/onboardingBaseline.js'
import { getBillOccurrencesForMonth } from './src/lib/bills.js'

const account = (id, name, balance, type = 'Bank') => ({ id, name, balance, type, color: '#fff' })
const bill = (id, desc, amount, due, type = 'expense', recur = 'monthly') => ({ id, desc, amount, due, type, recur })
const reference = '2026-12-26'
const schema = buildOnboardingBaseline([
  account('cash', ' Wallet ', '1000.50', 'Cash'),
  account('bank', ' Savings ', '2500'),
  account('investment', 'Stocks', '500', 'Investment'),
  account('credit', 'Credit card', '500.50', 'Credit Card'),
  account('zero', 'Zero balance', '0'),
  account('overdraft', 'Overdrawn bank', '-50.125'),
  account('zeroCard', 'Credit card with no debt', '0', 'Credit Card'),
], [
  bill('rent', ' Rent ', '900', '31'),
  bill('income', ' Salary ', '2000', '15', 'income'),
], reference)
assert.deepEqual(schema.accountErrors, {})
assert.deepEqual(schema.billErrors, {})
assert.equal(schema.accounts[0].name, 'Wallet')
assert.equal(schema.accounts[3].balance, -500.5)
assert.equal(schema.accounts[4].balance, 0)
assert.equal(schema.accounts[5].balance, -50.125)
assert.equal(schema.accounts[6].balance, 0)
assert.equal(schema.startingLiquidity, 3450.375)
assert.equal(schema.openingNetWorth, 3449.875)
assert.equal(schema.liquidAccountCount, 4)
assert.equal(schema.monthlyExpenses, 900)
assert.equal(schema.monthlyIncome, 2000)
assert.equal(schema.bills[0].freq, 'monthly')
assert.equal(schema.bills[0].recur, undefined)
assert.deepEqual(getBillOccurrencesForMonth(schema.bills[0], 2027, 1), ['2027-02-28'])
assert.equal(schema.income[0].recur, 'monthly')
assert.equal(schema.income[0].date, '2027-01-15')
assert.equal(schema.income[0].paymentStatus, 'unpaid')

const invalid = buildOnboardingBaseline([
  account('blankName', ' ', '100'),
  account('blankBalance', 'Bank', ''),
  account('invalid', 'Bank', 'not-a-number'),
  account('negativeCC', 'Card', '-10', 'Credit Card'),
  account('nonFinite', 'Bank', 'Infinity'),
  account('precise', 'Bank', '0.001'),
  account('overflow', 'Bank', '1e999'),
  account('ok', 'Bank', '90'),
], [
  bill('blankDesc', ' ', '90', '1'),
  bill('zero', 'Zero', '0', '1'),
  bill('negative', 'Negative', '-20', '1'),
  bill('blankDue', 'Blank', '100', ''),
  bill('fractionalDue', 'Fractional', '100', '1.5'),
  bill('tooLateDue', 'Late', '100', '32'),
  bill('freq', 'Weekly', '100', '1', 'expense', 'weekly'),
  bill('okBill', 'Rent', '20', '10'),
], reference)
assert.equal(Object.keys(invalid.accountErrors).length, 6)
assert.equal(Object.keys(invalid.billErrors).length, 7)
assert.deepEqual(invalid.accounts.map(a => a._id), ['precise', 'ok'])
assert.equal(invalid.accounts[0].balance, 0.001)
assert.deepEqual(invalid.bills.map(a => a._id), ['okBill'])
assert.equal(invalid.startingLiquidity, 90.001)
assert.equal(invalid.monthlyExpenses, 20)

const preciseBill = buildOnboardingBaseline([], [bill('small', 'Small recurring payment', '0.001', '1')], reference)
assert.equal(preciseBill.bills[0].amount, 0.001)
assert.deepEqual(preciseBill.billErrors, {})

const feb = buildOnboardingBaseline([], [bill('salary', 'Salary', '500', '31', 'income')], '2027-02-28')
assert.equal(feb.income[0].date, '2027-02-28')
const empty = buildOnboardingBaseline([], [], reference)
assert.deepEqual(empty.accountErrors, {})
assert.deepEqual(empty.billErrors, {})
assert.equal(empty.startingLiquidity, 0)
assert.equal(empty.monthlyExpenses, 0)
console.log('Onboarding validation, normalized records, liquidity, and monthly schedules passed.')
