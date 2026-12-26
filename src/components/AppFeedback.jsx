import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import styles from './AppFeedback.module.css'
import { isCurrentAppFeedbackSession } from '../lib/appFeedback'

const DEFAULT_TOAST = {
  title: 'Heads up',
  message: '',
  tone: 'info',
  duration: 4000,
}

const DEFAULT_CONFIRM = {
  title: 'Are you sure?',
  message: '',
  confirmLabel: 'Continue',
  cancelLabel: 'Cancel',
  tone: 'default',
}

export default function AppFeedback({ sessionToken, recoveryOnly = false }) {
  const recoveryRef = useRef(recoveryOnly)
  recoveryRef.current = recoveryOnly
  const [toast, setToast] = useState(null)
  const [confirmState, setConfirmState] = useState(null)
  const timerRef = useRef(null)
  const startedAtRef = useRef(0)
  const remainingRef = useRef(0)
  const confirmResolveRef = useRef(null)

  function clearTimer() {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  function dismissToast() {
    clearTimer()
    remainingRef.current = 0
    setToast(null)
  }

  function scheduleDismiss(ms) {
    clearTimer()
    remainingRef.current = ms
    startedAtRef.current = Date.now()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      remainingRef.current = 0
      setToast(null)
    }, ms)
  }

  function pauseTimer() {
    if (!timerRef.current) return
    clearTimer()
    const elapsed = Date.now() - startedAtRef.current
    remainingRef.current = Math.max(remainingRef.current - elapsed, 0)
  }

  function resumeTimer() {
    if (timerRef.current || remainingRef.current <= 0) return
    startedAtRef.current = Date.now()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      remainingRef.current = 0
      setToast(null)
    }, remainingRef.current)
  }

  function resolveConfirm(answer) {
    confirmResolveRef.current?.(answer && isCurrentAppFeedbackSession(sessionToken))
    confirmResolveRef.current = null
    setConfirmState(null)
  }

  useEffect(() => {
    if (!isCurrentAppFeedbackSession(sessionToken)) return undefined
    window.__buhayFeedbackSession = sessionToken

    function handleNotify(event) {
      if (event.detail?.session !== sessionToken || !isCurrentAppFeedbackSession(sessionToken)) return
      const detail = { ...DEFAULT_TOAST, ...(event.detail || {}), ...(recoveryRef.current ? { action: null } : {}) }
      clearTimer()
      setToast(detail)
      const duration = detail.duration || (detail.action ? 6000 : 4000)
      scheduleDismiss(duration)
    }

    function handleConfirm(event) {
      if (event.detail?.session !== sessionToken || !isCurrentAppFeedbackSession(sessionToken)) {
        event.detail?.resolve?.(false)
        return
      }
      confirmResolveRef.current?.(false)
      confirmResolveRef.current = event.detail?.resolve || null
      setConfirmState({ ...DEFAULT_CONFIRM, ...(event.detail || {}) })
    }

    function handleSessionChange() {
      if (isCurrentAppFeedbackSession(sessionToken)) return
      dismissToast()
      resolveConfirm(false)
    }

    window.addEventListener('buhay:feedback-session-change', handleSessionChange)
    window.addEventListener('buhay:notify', handleNotify)
    window.addEventListener('buhay:confirm', handleConfirm)

    return () => {
      if (window.__buhayFeedbackSession === sessionToken) window.__buhayFeedbackSession = null
      clearTimer()
      confirmResolveRef.current?.(false)
      confirmResolveRef.current = null
      window.removeEventListener('buhay:feedback-session-change', handleSessionChange)
      window.removeEventListener('buhay:notify', handleNotify)
      window.removeEventListener('buhay:confirm', handleConfirm)
    }
  }, [sessionToken])

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key !== 'Escape') return
      if (confirmState) resolveConfirm(false)
      else if (toast) dismissToast()
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [confirmState, toast])

  const actions = recoveryOnly ? [] : Array.isArray(toast?.action)
    ? toast.action
    : (toast?.action ? [toast.action] : [])

  async function handleAction(action) {
    if (recoveryRef.current || !isCurrentAppFeedbackSession(sessionToken)) return
    try {
      await action?.onClick?.()
    } finally {
      if (isCurrentAppFeedbackSession(sessionToken)) dismissToast()
    }
  }

  const liveText = toast
    ? [toast.title, toast.message].filter(Boolean).join('. ')
    : ''

  const content = (
    <>
      <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
        {liveText}
      </div>

      {toast && (
        <div className={styles.toastWrap}>
          <div
            className={`${styles.toast} ${styles[`tone${capitalizeTone(toast.tone)}`] || ''}`}
            role="status"
            onMouseEnter={pauseTimer}
            onMouseLeave={resumeTimer}
            onFocusCapture={pauseTimer}
            onBlurCapture={resumeTimer}
          >
            <div className={styles.toastCopy}>
              {toast.title && <div className={styles.toastTitle}>{toast.title}</div>}
              {toast.message && <div className={styles.toastMessage}>{toast.message}</div>}
            </div>
            {actions.length > 0 && (
              <div className={styles.toastActions}>
                {actions.map((action, index) => (
                  <button
                    key={index}
                    type="button"
                    className={styles.toastAction}
                    onClick={() => handleAction(action)}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className={styles.toastClose}
              onClick={dismissToast}
              aria-label="Dismiss message"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>
        </div>
      )}

      {confirmState && (
        <div className={styles.confirmOverlay} role="presentation" onClick={() => resolveConfirm(false)}>
          <div
            className={`${styles.confirmSheet} ${styles[`tone${capitalizeTone(confirmState.tone)}`] || ''}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="buhay-confirm-title"
            aria-describedby={confirmState.message ? 'buhay-confirm-message' : undefined}
            onClick={event => event.stopPropagation()}
          >
            <div className={styles.confirmHandle} aria-hidden="true" />
            <div className={styles.confirmBadge} aria-hidden="true">
              {confirmState.tone === 'danger' ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 9v4"/>
                  <path d="M12 17h.01"/>
                  <path d="M10.3 4.3 2.8 17.2A2 2 0 0 0 4.5 20h15a2 2 0 0 0 1.7-2.8L13.7 4.3a2 2 0 0 0-3.4 0Z"/>
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 20h9"/>
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>
                </svg>
              )}
            </div>
            <div className={styles.confirmTitle} id="buhay-confirm-title">{confirmState.title}</div>
            {confirmState.message && (
              <div className={styles.confirmMessage} id="buhay-confirm-message">{confirmState.message}</div>
            )}
            <div className={styles.confirmActions}>
              <button type="button" className={styles.cancelBtn} onClick={() => resolveConfirm(false)}>
                {confirmState.cancelLabel}
              </button>
              <button type="button" className={styles.confirmBtn} onClick={() => resolveConfirm(true)}>
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body)
  }
  return content
}

function capitalizeTone(tone = '') {
  return `${tone.charAt(0).toUpperCase()}${tone.slice(1)}`
}