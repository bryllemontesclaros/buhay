// In-session route guard for a confirmed destructive operation. A separate
// deletionPending profile marker lets a reload recover an interrupted flow.
const states = new Map()
const listeners = new Set()
export function getAccountDeletionState(uid) {
  return states.get(uid) || 'idle'
}
export function subscribeAccountDeletion(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function setAccountDeletionState(uid, state) {
  if (!uid || !['idle', 'active', 'needs-retry'].includes(state)) return
  if (state === 'idle') states.delete(uid)
  else states.set(uid, state)
  listeners.forEach(listener => listener())
}

// Only run after verified server cleanup and successful local queue purge.
// If final Auth removal fails, restore a minimal nonfinancial profile marker
// for the same signed-in user so the UI does not restart onboarding.
export async function finalizeAccountDeletion(uid, {
  currentUid, deleteProfile, deleteAuth, restoreRecoveryProfile,
}) {
  const assertOwner = () => {
    if (!uid || currentUid() !== uid) throw new Error('Your signed-in account changed.')
  }
  assertOwner()
  try {
    await deleteProfile()
    assertOwner()
    await deleteAuth()
  } catch (error) {
    if (currentUid() === uid) {
      try {
        await restoreRecoveryProfile()
      } catch {
        const recoveryError = new Error('Account cleanup or sign-in deletion failed, and the recovery profile could not be saved. Reconnect and retry account deletion; do not start a new setup.')
        recoveryError.code = 'cleanup/profile-recovery-incomplete'
        throw recoveryError
      }
    }
    throw error
  }
}
