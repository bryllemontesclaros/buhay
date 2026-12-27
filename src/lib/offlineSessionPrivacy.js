import { setQueueGeneration, setQueueStorageTrust } from './offlineQueueCore'

// Revoke future plaintext persistence on implicit UID switches, preserving
// pending records and holds. Keep this boundary synchronous and data-SDK-free.
export function forgetOfflineDeviceTrustOnSessionChange(uid) {
  if (!uid) return
  try {
    setQueueGeneration(localStorage, uid, `tx_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`)
    setQueueStorageTrust(localStorage, uid, false)
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('buhay:offline-queue-changed'))
  } catch {
    console.warn('Could not revoke offline device consent after the session changed.')
  }
}
