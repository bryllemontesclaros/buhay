// Keep auth/profile callbacks tied to a subscription generation as well as UID:
// a late callback from an earlier A session must not revive it after A -> B -> A.
export function createUidGenerationGuard(getCurrentUid) {
  let generation = 0
  let active = true
  return {
    begin(uid) {
      const token = ++generation
      return () => active && generation === token && (getCurrentUid() ?? null) === (uid ?? null)
    },
    close() {
      active = false
      generation += 1
    },
  }
}

export const ACCOUNT_DATA_COLLECTIONS = Object.freeze([
  'income', 'expenses', 'bills', 'goals', 'accounts', 'budgets', 'debts',
  'receipts', 'transfers', 'calendarEvents', 'balanceOverrideLog', 'portfolioHoldings',
])
const REQUIRED_KEYS = [...ACCOUNT_DATA_COLLECTIONS, 'profile']

export function createAccountHydration(uid) {
  return { uid, data: Object.fromEntries(ACCOUNT_DATA_COLLECTIONS.map(key => [key, []])), profile: {}, loaded: [] }
}

export function applyAccountSnapshot(state, uid, key, value) {
  if (state.uid !== uid || !REQUIRED_KEYS.includes(key)) return state
  const loaded = state.loaded.includes(key) ? state.loaded : [...state.loaded, key]
  return key === 'profile'
    ? { ...state, loaded, profile: value || {} }
    : { ...state, loaded, data: { ...state.data, [key]: Array.isArray(value) ? value : [] } }
}

export function isAccountHydrated(state, uid) {
  return Boolean(uid && state.uid === uid && REQUIRED_KEYS.every(key => state.loaded.includes(key)))
}
