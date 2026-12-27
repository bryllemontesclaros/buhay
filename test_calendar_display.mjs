import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { indexCalendarEvents, describeCalendarDay, compactCalendarAmount } from './src/lib/calendarDisplay.js'
import { normalizeDate } from './src/lib/utils.js'

test('calendar index preserves exact per-day transaction order and content', () => {
  const income = [{date:'2026-12-1',id:1},{date:'2026-12-01T05:00:00Z',id:2},{date:'2026-12-09',id:3}]
  const expenses = [{date:'2026-12-01',id:4}]
  const transfers = [{date:'2026-12-01',id:5}]
  const map = indexCalendarEvents(income,expenses,transfers,normalizeDate)
  for (const ds of ['2026-12-01','2026-12-09']) for (const [name, rows] of Object.entries({income,expenses,transfers})) assert.deepEqual(map.get(ds)[name],rows.filter(tx=>normalizeDate(tx.date)===ds))
})
test('calendar accessible date label has hidden balance and all event kinds', () => {
  const label=describeCalendarDay({ds:'2026-12-01',balanceLabel:'Balance hidden',hasIncome:true,hasExpense:true,hasTransfer:true,hasUnpaidBill:true,hasDebtDue:true,hasStatement:true})
  for(const word of ['Balance hidden','income','expenses','transfers','unpaid bills due','debt payment due','statement closes']) assert(label.includes(word))
  assert.equal((label.match(/December/g)||[]).length,1)
  assert(compactCalendarAmount(-.2).startsWith('−'))
  assert.equal(compactCalendarAmount(1200000000),'1B')
})
test('benchmark date indexing with synthetic 5,000 entries', () => {
  const rows=Array.from({length:5000},(_,i)=>({id:i,date:`2026-12-${1+i%31}`}))
  const groups={income:rows.slice(0,1800),expenses:rows.slice(1800,4200),transfers:rows.slice(4200)}
  const dates=Array.from({length:31},(_,i)=>`2026-12-${String(i+1).padStart(2,'0')}`)
  const old=()=>dates.map(ds=>Object.fromEntries(Object.entries(groups).map(([key,arr])=>[key,arr.filter(tx=>normalizeDate(tx.date)===ds)])))
  const indexed=()=>{const map=indexCalendarEvents(groups.income,groups.expenses,groups.transfers,normalizeDate);return dates.map(ds=>map.get(ds))}
  assert.deepEqual(indexed(),old());const timed=fn=>{const t=performance.now();for(let i=0;i<10;i++)fn();return performance.now()-t}
  console.log(`Synthetic 5k index vs filter (10 loops): ${timed(indexed).toFixed(2)}ms vs ${timed(old).toFixed(2)}ms`)
})
