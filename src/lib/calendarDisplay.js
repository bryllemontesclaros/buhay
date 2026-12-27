// Date-keyed UI index; preserves original order and never changes ledger values.
export function indexCalendarEvents(income, expenses, transfers, normalizeDate) {
  const map = new Map()
  for (const [kind, entries] of Object.entries({ income, expenses, transfers })) {
    for (const entry of entries) {
      const date = normalizeDate(entry.date)
      if (!map.has(date)) map.set(date, { income: [], expenses: [], transfers: [] })
      map.get(date)[kind].push(entry)
    }
  }
  return map
}
export function describeCalendarDay({ ds, balanceLabel, hasIncome, hasExpense, hasTransfer, hasUnpaidBill, hasDebtDue, hasStatement, hasManualBalance, isToday, isSelected }) {
  return [new Date(`${ds}T00:00:00`).toLocaleDateString('en-PH', { month:'long', day:'numeric', year:'numeric' }), balanceLabel,
    hasIncome && 'income', hasExpense && 'expenses', hasTransfer && 'transfers', hasUnpaidBill && 'unpaid bills due',
    hasDebtDue && 'debt payment due', hasStatement && 'statement closes', hasManualBalance && 'manual balance override', isToday && 'today', isSelected && 'selected'].filter(Boolean).join(', ')
}
export function compactCalendarAmount(value) {
  const numeric = Number(value) || 0, abs = Math.abs(numeric), sign = numeric < 0 ? '−' : ''
  if (abs === 0) return '0'
  if (abs < 1) return numeric < 0 ? '−<1' : '<1'
  for (const [unit, divisor] of [['B',1e9],['M',1e6],['k',1e3]]) {
    if (abs >= divisor) return `${sign}${Math.round(abs / divisor)}${unit}`
  }
  return `${sign}${Math.round(abs)}`
}
