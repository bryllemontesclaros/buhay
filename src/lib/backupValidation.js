// Validate semantic content separately from JSON shape. The app has historical
// variants (description/name, category/cat, bills with type "expense", signed
// credit balances and crypto/savings transfers). Unknown JSON metadata remains
// portable, but known fields must not be malformed or silently coerced.
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key)
const string = value => typeof value === 'string'
const nonempty = value => string(value) && value.trim().length > 0
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = value => typeof value === 'number' && Number.isFinite(value)
const nonnegative = value => finite(value) && value >= 0
const timestamp = nonnegative
const bool = value => typeof value === 'boolean'
const date = value => {
  if (!string(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
const month = value => string(value) && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
const currency = value => string(value) && /^[A-Z]{3}$/.test(value)
const documentId = value => nonempty(value) && value.trim() === value
  && value !== '.' && value !== '..' && !/[\/\\\\\u0000-\u001f\u007f]/.test(value)
  && !/^__.*__$/.test(value) && new TextEncoder().encode(value).length <= 1500
const ref = value => value === '' || value === null || documentId(value)
const oneOf = values => value => values.includes(value)
const dateOrEmpty = value => value === '' || value === null || date(value)
const dayOrDate = value => dateOrEmpty(value) || (Number.isInteger(value) && value >= 1 && value <= 31)
  || (string(value) && /^(?:[1-9]|[12]\d|3[01])$/.test(value))
const recurrence = oneOf(['', 'daily', 'weekly', 'bi-weekly', 'tri-weekly', 'quad-weekly', 'semi-monthly', 'monthly', 'quarterly', 'yearly'])
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

function check(source, key, test, label) {
  if (own(source, key) && !test(source[key])) throw new Error(`Invalid ${label}.${key} in backup.`)
}

function many(source, fields, test, label) {
  fields.forEach(key => check(source, key, test, label))
}

function required(source, key, test, label) {
  if (!own(source, key) || !test(source[key])) throw new Error(`Invalid or missing ${label}.${key} in backup.`)
}

function normalizeLegacyNumber(row, key, legacy) {
  if (!legacy || !own(row, key) || typeof row[key] !== 'string' || !numeric.test(row[key])) return
  const number = Number(row[key])
  if (Number.isFinite(number)) row[key] = number
}

function validatePeriodKey(key, label) {
  if (!documentId(key)) throw new Error(`Invalid ${label}.paidPeriods key in backup.`)
  return key
}

function validatePeriodPayment(value, label, legacy, nested = false) {
  // Historical paid-period entries may be plain booleans, while newer ones
  // carry settlement metadata. Reject arbitrary nested arrays/objects as dates.
  if (value === null || bool(value)) return value
  if (!record(value)) throw new Error(`Invalid ${label} in backup.`)
  const payment = { ...value }
  normalizeLegacyNumber(payment, 'amount', legacy)
  normalizeLegacyNumber(payment, 'paidAt', legacy)
  check(payment, 'amount', nonnegative, label)
  check(payment, 'paidAt', timestamp, label)
  check(payment, 'paid', bool, label)
  many(payment, ['expenseId', 'accountId', 'transferId', 'operationId'], ref, label)
  many(payment, ['date', 'dueDate'], dateOrEmpty, label)
  if (own(payment, 'linkedPayments')) {
    if (nested || !Array.isArray(payment.linkedPayments) || !payment.linkedPayments.length) throw new Error(`Invalid ${label}.linkedPayments in backup.`)
    const entries = payment.linkedPayments
    for (const entry of entries) {
      if (!record(entry) || Object.keys(entry).some(key => !['transferId','amount','date'].includes(key)) || !documentId(entry.transferId) || !nonnegative(entry.amount) || entry.amount <= 0 || !date(entry.date)) throw new Error(`Invalid ${label}.linkedPayments in backup.`)
    }
    const last = entries.at(-1)
    if (new Set(entries.map(entry => entry.transferId)).size !== entries.length || payment.transferId !== last.transferId || payment.amount !== last.amount || payment.date !== last.date) throw new Error(`Invalid ${label}.linkedPayments in backup.`)
  }
  if (own(payment, 'legacyMarker')) {
    if (nested || !own(payment, 'linkedPayments')) throw new Error(`Invalid ${label}.legacyMarker in backup.`)
    payment.legacyMarker = validatePeriodPayment(payment.legacyMarker, label + '.legacyMarker', legacy, true)
  }
  return payment
}

export function validateBackupRow(collection, input, { legacy = false } = {}) {
  const row = { ...input }
  const label = collection
  const moneyFields = ['amount', 'balance', 'target', 'current', 'pocketBalance', 'limit', 'originalAmount', 'interestRate',
    'minPayment', 'creditLimit', 'quantity', 'qty', 'averageCost', 'buyPrice', 'rawBuyPrice', 'unitBuyPrice', 'currentPrice', 'rawCurrentPrice', 'price', 'tokens', 'tokenPrice',
    'previousBalance', 'nextBalance', 'difference', 'due', 'dueDay', 'dueMonth', 'createdAt', 'updatedAt', 'paidAt']
  moneyFields.forEach(key => normalizeLegacyNumber(row, key, legacy))
  if (legacy) {
    for (const key of ['date', 'startDate', 'endDate', 'dueDateOverride', 'dateKey', 'targetDate', 'deadline']) {
      if (typeof row[key] !== 'string') continue
      const short = row[key].match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
      if (short) row[key] = `${short[1]}-${short[2].padStart(2, '0')}-${short[3].padStart(2, '0')}`
    }
    if (typeof row.paymentStatus === 'string' && ['paid', 'unpaid'].includes(row.paymentStatus.toLowerCase())) {
      row.paymentStatus = row.paymentStatus.toLowerCase()
    }
  }
  many(row, ['name', 'desc', 'title', 'cat', 'category', 'subcat', 'notes', 'color', 'source', 'presetKey', 'contactName',
    'fromAccountName', 'toAccountName', 'fromGoalName', 'toGoalName', 'coinId', 'coinSymbol', 'symbol', 'wallet', 'scope', 'institution'], string, label)
  many(row, ['accountId', 'fromAccountId', 'toAccountId', 'fromGoalId', 'toGoalId', 'debtId', 'billId',
    'receiptId', 'holdingId', 'recurrenceSourceId', 'sourceScheduleId', 'originalDebtId', 'lastPaidExpenseId'], ref, label)
  many(row, ['accountBalanceLinked', 'accountBalanceApplied', 'active', 'paused', 'isRecurringTemplate', 'isBill',
    'isDebtPayment', 'paid', 'autoDeduct', 'isCustom', 'isVirtual', 'isCreditCard', 'isDebt', 'autoPay', 'excludeFromNetWorth'], bool, label)
  many(row, ['createdAt', 'updatedAt'], timestamp, label)
  check(row, 'paidAt', value => value === null || timestamp(value), label)
  many(row, ['date', 'startDate', 'endDate', 'dueDateOverride', 'dateKey', 'targetDate', 'deadline'], dateOrEmpty, label)
  // Statement and due days are also stored as simple day-of-month strings.
  many(row, ['dueDate', 'statementDate'], dayOrDate, label)
  check(row, 'paymentStatus', oneOf(['paid', 'unpaid']), label)
  check(row, 'recur', recurrence, label)
  check(row, 'freq', recurrence, label)
  many(row, ['currency', 'buyCurrency', 'currentPriceCurrency', 'priceCurrency'], currency, label)
  check(row, 'billingCycle', string, label)
  many(row, ['billPeriodKey', 'lastPaidPeriod', 'recurrenceOccurrenceKey', 'occurrenceKey'], ref, label)
  many(row, ['target', 'current', 'pocketBalance', 'limit', 'originalAmount', 'interestRate', 'minPayment', 'creditLimit',
    'quantity', 'qty', 'averageCost', 'buyPrice', 'rawBuyPrice', 'unitBuyPrice', 'currentPrice', 'rawCurrentPrice', 'price', 'tokens', 'tokenPrice'], nonnegative, label)
  check(row, 'amount', collection === 'balanceOverrideLog' ? finite : nonnegative, label)
  many(row, ['balance', 'previousBalance', 'nextBalance', 'difference'], finite, label)
  // Account IDs are logical references scoped to the receiving account; the
  // crypto pseudo-account form crypto:<coin> also passes the safe ID test.
  if (row.accountBalanceLinked === true && !nonempty(row.accountId) && collection !== 'transfers') {
    throw new Error(`Invalid linked account in ${label} backup.`)
  }

  if (collection === 'accounts') {
    required(row, 'balance', finite, label)
    check(row, 'name', nonempty, label)
    check(row, 'type', oneOf(['Bank', 'E-wallet', 'Cash', 'Investment', 'Other', 'Credit Card']), label)
  } else if (collection === 'income' || collection === 'expenses') {
    required(row, 'amount', nonnegative, label)
    check(row, 'type', oneOf([collection === 'income' ? 'income' : 'expense']), label)
  } else if (collection === 'bills') {
    required(row, 'amount', nonnegative, label)
    check(row, 'name', nonempty, label)
    check(row, 'type', oneOf(['bill', 'expense']), label)
    check(row, 'due', value => Number.isInteger(value) && value >= (['weekly', 'bi-weekly'].includes(row.freq) ? 0 : 1)
      && value <= (['weekly', 'bi-weekly'].includes(row.freq) ? 6 : 31), label)
    check(row, 'dueMonth', value => Number.isInteger(value) && value >= 0 && value <= 11, label)
  } else if (collection === 'transfers') {
    required(row, 'amount', nonnegative, label)
    check(row, 'type', oneOf(['transfer', 'crypto_buy', 'crypto_sell']), label)
    check(row, 'debtPeriodKey', value => month(value) || date(value), label)
    check(row, 'debtBalanceDelta', value => nonnegative(value) && value <= row.amount, label)
    if (own(row, 'debtPeriodKey') && (row.type !== 'transfer' || row.source !== 'debt-payment' || !own(row, 'debtBalanceDelta'))) throw new Error('Invalid linked debt payment metadata in backup.')
  } else if (collection === 'goals') {
    required(row, 'target', nonnegative, label)
    required(row, 'current', nonnegative, label)
    check(row, 'name', nonempty, label)
    if (own(row, 'pocketBalance') && row.pocketBalance > row.current) throw new Error('Invalid savings goal pocket balance in backup.')
  } else if (collection === 'debts') {
    required(row, 'balance', finite, label)
    check(row, 'name', nonempty, label)
    check(row, 'type', oneOf(['Credit Card', 'Loan', 'Informal']), label)
  } else if (collection === 'budgets') {
    required(row, 'limit', nonnegative, label)
    check(row, 'cat', nonempty, label)
  } else if (collection === 'portfolioHoldings') {
    // Older holdings used qty. It carries the same quantity semantics.
    if (!own(row, 'quantity') && own(row, 'qty')) row.quantity = row.qty
    required(row, 'quantity', nonnegative, label)
    many(row, ['name', 'symbol', 'coinId'], nonempty, label)
  } else if (collection === 'calendarEvents') {
    check(row, 'title', nonempty, label)
  } else if (collection === 'balanceOverrideLog') {
    // Old reconciliation logs had before/after/difference instead of amount.
    // Preserve that well-typed shape without inventing a new override value.
    if (own(row, 'amount')) {
      required(row, 'amount', finite, label)
      check(row, 'action', oneOf(['set', 'clear']), label)
      check(row, 'dateKey', date, label)
    } else {
      many(row, ['previousBalance', 'nextBalance', 'difference'], finite, label)
      for (const key of ['previousBalance', 'nextBalance', 'difference']) required(row, key, finite, label)
      required(row, 'date', date, label)
      required(row, 'accountId', documentId, label)
    }
  }

  if (own(row, 'paidPeriods')) {
    if (!record(row.paidPeriods)) throw new Error(`Invalid ${label}.paidPeriods in backup.`)
    row.paidPeriods = Object.fromEntries(Object.entries(row.paidPeriods).map(([key, value]) =>
      [validatePeriodKey(key, label), validatePeriodPayment(value, `${label}.paidPeriods`, legacy)]))
  }
  for (const key of Object.keys(row)) {
    if (key.startsWith('paidPeriods.')) {
      validatePeriodKey(key.slice('paidPeriods.'.length), label)
      row[key] = validatePeriodPayment(row[key], `${label}.paidPeriods`, legacy)
    }
  }
  return row
}

export function validateBackupProfileValue(key, value) {
  if (key === 'dailyBalanceOverrides' || key === 'monthStartBalances') {
    const keyCheck = key === 'dailyBalanceOverrides' ? date : month
    return record(value) && Object.entries(value).every(([k, v]) => keyCheck(k) && finite(v))
  }
  if (key === 'notificationPrefs') return record(value) && Object.values(value).every(bool)
  if (key === 'cryptoPrices') return record(value) && Object.values(value).every(item => {
    if (nonnegative(item)) return true // Legacy single numeric price.
    return record(item) && Object.entries(item).every(([key, entry]) => key === 'source' ? string(entry) : nonnegative(entry))
  })
  if (key === 'cryptoForexRate') return finite(value) && value > 0
  if (key === 'currency') return currency(value)
  if (key === 'preferredSpace') return nonempty(value)
  return false
}
