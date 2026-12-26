// Undefined means a default may still be supplied when accounts finish loading.
// An empty string is an explicit ledger-only selection and must never default.
export function initializeComposerAccountId(accountId, defaultAccountId) {
  return accountId ?? (defaultAccountId || undefined)
}

export function resolveComposerAccountId(accountId, defaultAccountId) {
  return initializeComposerAccountId(accountId, defaultAccountId) ?? ''
}

// React state updates may be batched. A shared synchronous guard prevents
// simultaneous keyboard/click submissions before the busy UI renders.
export function tryBeginTransactionSubmit(lockRef) {
  if (lockRef.current) return false
  lockRef.current = true
  return true
}

export function endTransactionSubmit(lockRef) {
  lockRef.current = false
}

// Keep a legacy account reference non-impacting when editing or logging a
// recurrence; a newly chosen account is linked normally.
export function composerAccountIsLinked(accountId, existingEntry) {
  return Boolean(accountId) && !(existingEntry?.accountId === accountId && existingEntry.accountBalanceLinked === false)
}

// A retry of an unchanged draft must reuse the write ID if a previously
// attempted network write actually succeeded without returning a receipt.
export function getComposerSubmitId(attemptRef, scope, payload, createId) {
  const key = JSON.stringify([scope, payload])
  if (attemptRef.current?.key !== key) attemptRef.current = { key, id: createId() }
  return attemptRef.current.id
}

// Keep the user's explicit ledger-only choice valid, but reject dangling IDs
// rather than silently relinking an entry after the accounts list changes.
export function getComposerAccountError(accountId, accounts = []) {
  if (!accountId || (Array.isArray(accounts) && accounts.some(account => account?._id === accountId))) return null
  return 'The selected account is no longer available. Choose another account or No account selected.'
}

export function canDismissTransactionComposer(lockRef) {
  return !lockRef.current
}
