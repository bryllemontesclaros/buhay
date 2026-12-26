import assert from 'node:assert/strict'
import { discardUnownedCryptoCache, getAccountCryptoPreferences, DEFAULT_FOREX_RATE } from './src/lib/crypto.js'
import { getBuhayTotalAssets, getBuhayNetWorth } from './src/lib/finance.js'

const oldCache = JSON.stringify({ data: { bitcoin: { php: 99000 }, priorCoin: { php: 22 } }, forexRate: 99 })
const storage = new Map([['buhay_crypto_prices_v6', oldCache], ['buhay_crypto_prices_v7', oldCache], ['unrelated', 'keep']])
const fakeStorage = { getItem: key => storage.get(key) ?? null, removeItem: key => storage.delete(key) }
const priorWindow = globalThis.window
const priorStorage = globalThis.localStorage
try {
  globalThis.window = { localStorage: fakeStorage }
  Object.defineProperty(globalThis, 'localStorage', { value: fakeStorage, configurable: true, writable: true })
  const profile = { cryptoPrices: { bitcoin: { php: 6000 } }, cryptoForexRate: 60 }
  const holdings = [{ coinId: 'bitcoin', symbol: 'BTC', quantity: 2, currentPrice: 5000, currency: 'PHP' }]
  assert.deepEqual(getAccountCryptoPreferences(profile), { prices: profile.cryptoPrices, forexRate: 60 })
  assert.deepEqual(getAccountCryptoPreferences({}), { prices: {}, forexRate: DEFAULT_FOREX_RATE })
  assert.deepEqual(getAccountCryptoPreferences({ cryptoPrices: {}, cryptoForexRate: 63 }), { prices: {}, forexRate: 63 })
  assert.equal(getBuhayTotalAssets([], holdings, null), 10000, 'No account may inherit origin-wide cached quotes')
  assert.equal(getBuhayTotalAssets([], holdings, profile.cryptoPrices, [], profile.cryptoForexRate), 12000)
  assert.equal(getBuhayNetWorth([], [], [], holdings, null, profile.cryptoPrices, profile.cryptoForexRate), 12000)
  assert.equal(getBuhayTotalAssets([], [{ ...holdings[0], currentPrice: 10, currency: 'USD' }], null, [], 50), 1000)
  discardUnownedCryptoCache(fakeStorage)
  assert.equal(storage.has('buhay_crypto_prices_v6'), false)
  assert.equal(storage.has('buhay_crypto_prices_v7'), false)
  assert.equal(storage.get('unrelated'), 'keep')
  assert.deepEqual(profile.cryptoPrices, { bitcoin: { php: 6000 } }, 'Keep valid cloud prices unchanged')
  console.log('Crypto isolation checks passed')
} finally {
  if (priorWindow === undefined) delete globalThis.window
  else globalThis.window = priorWindow
  if (priorStorage === undefined) delete globalThis.localStorage
  else Object.defineProperty(globalThis, 'localStorage', { value: priorStorage, configurable: true, writable: true })
}
