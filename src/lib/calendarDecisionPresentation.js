// Presentation only: dates and obligations supplied by the existing calendar.
export function calendarDecisionPresentation({ focusDate, minDate, today, mode, deadlines = [], privacyMode = false }) {
  const metric = mode === 'netWorth' ? 'Net worth' : 'Cash balance'
  const dateStatus = date => !date ? 'Unknown date' : date === today ? 'Today' : date > today ? 'Projected' : 'Past day'
  const nextDeadline = deadlines.find(item => item.date >= today) || null
  return {
    metric,
    focusStatus: dateStatus(focusDate),
    minimumStatus: privacyMode ? '' : dateStatus(minDate),
    minimumDate: privacyMode ? '' : minDate,
    nextDeadline: privacyMode ? null : nextDeadline,
    hasUpcomingDeadline: !privacyMode && Boolean(nextDeadline),
  }
}
