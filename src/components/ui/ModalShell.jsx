import React, { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useManagedModal } from '../../lib/modalStack.jsx'

/**
 * Shared accessible modal shell component providing:
 * - createPortal rendering to document.body
 * - role="dialog" and aria-modal="true" semantics
 * - Global Escape key listener to close
 * - Safe backdrop click dismissal
 * - Focus trapping (Tab / Shift+Tab)
 * - Automatic focus restoration to previously active element on close
 * - Body scroll locking while open
 */
export default function ModalShell({
  isOpen = true,
  onClose,
  title,
  titleId: customTitleId,
  ariaLabel,
  overlayClassName = '',
  className = '',
  overlayStyle,
  style,
  closeOnEscape = true,
  closeOnBackdrop = true,
  lockScroll = true,
  panelRef: suppliedPanelRef,
  returnFocusRef,
  initialFocusRef,
  ariaBusy,
  ariaDescribedBy,
  children,
}) {
  const localPanelRef = useRef(null)
  const panelRef = suppliedPanelRef || localPanelRef
  useManagedModal({ open: isOpen, panelRef, onClose, closeOnEscape, lockScroll, returnFocusRef, initialFocusRef })
  const generatedId = useId()
  const effectiveTitleId = customTitleId || (title ? `modal-title-${generatedId}` : undefined)
  const [viewportStyle, setViewportStyle] = useState(null)
  const viewportKeyRef = useRef('')

  // Keep the modal inside the visible screen when the mobile keyboard opens.
  // The app locks the layout viewport, so fixed overlays would otherwise sit behind the keyboard.
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined
    const vv = window.visualViewport
    if (!vv) return undefined
    let rafId = 0
    let settleTimer = 0
    let settleUntil = 0

    function keepFocusedFieldVisible() {
      const panel = panelRef.current
      const active = document.activeElement
      if (!panel || !active || !panel.contains(active)) return
      const panelRect = panel.getBoundingClientRect()
      const activeRect = active.getBoundingClientRect()
      // Sticky action bars cover the bottom of the scrolled sheet.
      const actions = panel.querySelector('[class*="modalActions"]')
      const reserve = actions
        ? Math.min(Math.max(0, panelRect.bottom - actions.getBoundingClientRect().top), panelRect.height)
        : 0
      const visibleBottom = panelRect.bottom - reserve
      if (activeRect.bottom > visibleBottom - 8) {
        panel.scrollTop += activeRect.bottom - visibleBottom + 12
      } else if (activeRect.top < panelRect.top + 8) {
        panel.scrollTop -= panelRect.top - activeRect.top + 12
      }
    }

    function applyViewportStyle(next) {
      const key = next ? `${next.top}|${next.height}` : ''
      if (key === viewportKeyRef.current) return
      viewportKeyRef.current = key
      setViewportStyle(next)
    }

    function updateViewport() {
      const layoutHeight = window.innerHeight
      const height = vv.height
      const scale = vv.scale || 1
      // Only a visual viewport much shorter than the layout viewport means the keyboard is open.
      // iOS 26 can leave a stale offsetTop after the keyboard closes, so offsetTop alone is ignored.
      if (scale === 1 && layoutHeight - height > 60) {
        // Safari pans the visual viewport (offsetTop) to reveal the field.
        // Start the overlay at that pan and end it at the top of the keyboard.
        const top = Math.min(Math.max(0, vv.offsetTop || 0), layoutHeight - height)
        applyViewportStyle({ top: `${top}px`, height: `${height}px`, bottom: 'auto', left: '0', right: '0' })
        window.cancelAnimationFrame(rafId)
        rafId = window.requestAnimationFrame(keepFocusedFieldVisible)
      } else {
        applyViewportStyle(null)
      }
    }

    // The keyboard animates and Safari re-pans while it opens or closes.
    // Re-measure for a short window after every change so the sheet follows it.
    function resettle(duration = 420) {
      settleUntil = Math.max(settleUntil, performance.now() + duration)
      if (settleTimer) return
      const tick = () => {
        updateViewport()
        keepFocusedFieldVisible()
        if (performance.now() < settleUntil) {
          settleTimer = window.setTimeout(tick, 50)
        } else {
          settleTimer = 0
        }
      }
      tick()
    }

    const onViewportChange = () => resettle()
    const onFocusChange = () => resettle()

    updateViewport()
    resettle(200)
    vv.addEventListener('resize', onViewportChange)
    vv.addEventListener('scroll', onViewportChange)
    window.addEventListener('resize', onViewportChange)
    document.addEventListener('focusin', onFocusChange)
    document.addEventListener('focusout', onFocusChange)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(settleTimer)
      vv.removeEventListener('resize', onViewportChange)
      vv.removeEventListener('scroll', onViewportChange)
      window.removeEventListener('resize', onViewportChange)
      document.removeEventListener('focusin', onFocusChange)
      document.removeEventListener('focusout', onFocusChange)
    }
  }, [isOpen])

  if (!isOpen || typeof document === 'undefined') return null

  const handleOverlayClick = event => {
    if (closeOnBackdrop && event.target === event.currentTarget) {
      onClose?.()
    }
  }

  return createPortal(
    <div
      className={overlayClassName}
      style={{ ...overlayStyle, ...(viewportStyle || {}) }}
      role="presentation"
      onClick={handleOverlayClick}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-busy={ariaBusy}
        aria-describedby={ariaDescribedBy}
        aria-labelledby={effectiveTitleId}
        aria-label={!effectiveTitleId ? (ariaLabel || title || 'Dialog') : undefined}
        className={className}
        style={{ ...style, ...(viewportStyle ? { maxHeight: '100%' } : {}) }}
        onClick={e => e.stopPropagation()}
      >
        {typeof children === 'function' ? children({ titleId: effectiveTitleId }) : children}
      </div>
    </div>,
    document.body
  )
}

