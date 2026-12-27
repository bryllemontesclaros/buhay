import { useLayoutEffect, useRef } from 'react'
import { registerManagedModal } from './modalStack.js'
export { hasActiveManagedModal, isTopManagedModal } from './modalStack.js'

export function useManagedModal({ open = true, panelRef, ...options }) {
  const latest = useRef(options)
  latest.current = options
  // Register before paint/MutationObserver to avoid transient parent inertness.
  useLayoutEffect(() => {
    if (!open || !panelRef?.current || typeof document === 'undefined') return
    return registerManagedModal(panelRef.current, () => latest.current)
  }, [open, panelRef])
}
