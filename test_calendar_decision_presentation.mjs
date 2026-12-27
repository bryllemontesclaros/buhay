import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarDecisionPresentation } from './src/lib/calendarDecisionPresentation.js'

const base = {
  focusDate: '2026-12-27',
  minDate: '2026-12-15',
  today: '2026-12-26',
  mode: 'cash',
  deadlines: [{ date: '2026-12-24', name: 'Earlier date' }, { date: '2026-12-28', name: 'Synthetic bill' }],
}
test('month-wide minimum distinguishes past from projection; next date excludes earlier dates', () => {
  const output = calendarDecisionPresentation(base)
  assert.equal(output.metric, 'Cash balance')
  assert.equal(output.focusStatus, 'Projected')
  assert.equal(output.minimumStatus, 'Past day')
  assert.equal(output.nextDeadline.name, 'Synthetic bill')
})
test('net worth mode and today are explicitly labeled', () => {
  const output = calendarDecisionPresentation({ ...base, focusDate: base.today, minDate: '2026-12-31', mode: 'netWorth' })
  assert.equal(output.metric, 'Net worth')
  assert.equal(output.focusStatus, 'Today')
  assert.equal(output.minimumStatus, 'Projected')
})
test('no future obligation and privacy mode avoid presenting private-derived dates or names', () => {
  assert.equal(calendarDecisionPresentation({ ...base, deadlines: [base.deadlines[0]] }).nextDeadline, null)
  const output = calendarDecisionPresentation({ ...base, privacyMode: true })
  assert.equal(output.nextDeadline, null)
  assert.equal(output.minimumDate, '')
  assert.equal(output.minimumStatus, '')
  assert.equal(output.hasUpcomingDeadline, false)
})
