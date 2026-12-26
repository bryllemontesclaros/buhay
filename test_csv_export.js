import assert from 'node:assert/strict'
import test from 'node:test'
import { generateStructuredCSV } from './src/lib/exportEngine.js'

// Parse emitted cells, including embedded delimiters, quote escapes and CRLF.
// Verify the exported value, rather than relying on unsafe substring matching.
function parseCSV(csv) {
  assert.equal(csv[0], '\uFEFF')
  const rows = []
  let row = [], field = '', quoted = false
  for (let i = 1; i < csv.length; i++) {
    const ch = csv[i]
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') { field += '"'; i++ }
      else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') {
      assert.equal(field, '', 'a quote must start an empty field')
      quoted = true
    } else if (ch === ',') {
      row.push(field); field = ''
    } else if (ch === '\r' && csv[i + 1] === '\n') {
      row.push(field); rows.push(row); row = []; field = ''; i++
    } else {
      field += ch
    }
  }
  assert.equal(quoted, false, 'CSV quotes must be balanced')
  rows.push([...row, field])
  return rows
}

test('formula-like text is neutralized without corrupting row structure or ordinary text', () => {
  const suspicious = [
    '=1+2', '+1+2', '-1+2', '@SUM(1,2)',
    '  =1+2', '\t=1+2', '\r\n@SUM(1,2)', '\u0000+1+2',
    '\uFEFF-1+2', '\u200B=1+2', '\u00A0=1+2',
    '＝1+2', '＋1+2', '－1+2', '＠SUM(1,2)',
    '\tplain text', '=1+2"\r\n,=3+4',
  ]
  const normal = ['Dinner, "special"', 'second\r\nline', '  Leading spaces', "O'Brien", '₱ 100', 'Lunch = 10']
  const fixture = {
    expenses: [...suspicious, ...normal].map((desc, i) => ({
      date: '2026-12-01', desc, amount: 10, notes: `synthetic-${i}`,
    })),
  }
  const profile = { name: 'Test"\r\n,=2+3' }
  const before = structuredClone(fixture)
  const rows = parseCSV(generateStructuredCSV(fixture, profile))
  const records = rows.filter(r => r[0] === 'Expense')
  assert.equal(records.length, suspicious.length + normal.length)
  assert.ok(records.every(r => r.length === 10))
  assert.deepEqual(records.map(r => r[2]), [...suspicious.map(text => "'" + text), ...normal])
  assert.equal(rows[1].length, 1, 'embedded profile text must not create a new cell or row')
  assert.ok(rows[1][0].includes(profile.name))
  assert.deepEqual(fixture, before, 'CSV sanitization must not mutate stored or backup values')
})

test('every export section neutralizes text but preserves genuine signed numeric values', () => {
  const rows = parseCSV(generateStructuredCSV({
    income: [{ date: '2026-12-01', desc: 'Salary', amount: 200.25, cat: '=unsafe', subcat: '  +unsafe', accountName: '@unsafe', notes: '-unsafe' }],
    transfers: [{ date: '2026-12-01', desc: 'Transfer', amount: 2.5, fromAccountName: '\t=unsafe' }],
    accounts: [{ _id: 'a', name: '=account', type: '+type', institution: '-institution', balance: -20.50 }],
    bills: [{ name: '+bill', cat: '@category', dueDate: ' =due', freq: '=frequency', amount: 15 }],
    budgets: [{ cat: '@budget', limit: 123.45, notes: '\u200B=note' }],
    goals: [{ name: '=goal', target: 100, current: -10, targetDate: '-date' }],
    debts: [{ name: '+debt', balance: -30, apr: -5.25, minPayment: 2, targetDate: '@date' },
      { name: 'Invalid numeric values', balance: '=1+2', apr: '=1+2', minPayment: 'Infinity' }],
    portfolioHoldings: [{ name: '@asset', symbol: '=coin', qty: -0.25, currentPrice: 10 }],
  }))
  assert.deepEqual(rows.find(r => r[0] === 'Income').slice(3, 7), ["'=unsafe", "'  +unsafe", "'@unsafe", '200.25'])
  assert.equal(rows.find(r => r[0] === 'Income')[9], "'-unsafe")
  assert.equal(rows.find(r => r[0] === 'Transfer')[5], "'\t=unsafe")
  assert.deepEqual(rows.find(r => r[0] === "'=account"), ["'=account", "'+type", "'-institution", '-20.50', 'Yes'])
  assert.deepEqual(rows.find(r => r[0] === "'+bill"), ["'+bill", "'@category", "' =due", "'=frequency", '15.00', 'Manual'])
  assert.deepEqual(rows.find(r => r[0] === "'@budget"), ["'@budget", '123.45', "'\u200B=note"])
  assert.deepEqual(rows.find(r => r[0] === "'=goal"), ["'=goal", '100.00', '-10.00', '-10%', "'-date"])
  assert.deepEqual(rows.find(r => r[0] === "'+debt"), ["'+debt", '-30.00', '-5.25%', '2.00', "'@date"])
  assert.deepEqual(rows.find(r => r[0] === 'Invalid numeric values').slice(1, 4), ['0.00', '0%', '0.00'])
  assert.deepEqual(rows.find(r => r[0] === "'@asset"), ["'@asset", "'=coin", '-0.25', '10.00', '-2.50'])
})

test('reported net worth uses only the explicit account profile crypto preferences', () => {
  const data = { portfolioHoldings: [{ coinId: 'bitcoin', symbol: 'BTC', quantity: 2, currentPrice: 5000, currency: 'PHP' }] }
  const currentProfile = { cryptoPrices: { bitcoin: { php: 6000 } }, cryptoForexRate: 60 }
  const currentSummary = parseCSV(generateStructuredCSV(data, currentProfile)).find(row => row[0] === 'EXECUTIVE SUMMARY')
  const noProfileSummary = parseCSV(generateStructuredCSV(data, {})).find(row => row[0] === 'EXECUTIVE SUMMARY')
  assert.equal(currentSummary[1], 'Net Worth: ₱12,000.00')
  assert.equal(noProfileSummary[1], 'Net Worth: ₱10,000.00')
})
