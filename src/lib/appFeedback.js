let activeSession = Object.freeze({ uid: null, generation: 0 })

export function getAppFeedbackSession() {
  return activeSession
}

export function isCurrentAppFeedbackSession(session) {
  return Boolean(session && session === activeSession)
}

export function beginAppFeedbackSession(uid) {
  activeSession = Object.freeze({ uid: uid ?? null, generation: activeSession.generation + 1 })
  // Cancel old confirmation promises and timers immediately, before React
  // commits its keyed-remount of the feedback portal.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('buhay:feedback-session-change', { detail: { session: activeSession } }))
  }
  return activeSession
}

function feedbackReady(session) {
  return typeof window !== 'undefined'
    && isCurrentAppFeedbackSession(session)
    && window.__buhayFeedbackSession === session
}

function notifyScoped(session, input, options = {}) {
  if (!feedbackReady(session)) return
  const detail = typeof input === 'string'
    ? { message: input, ...options }
    : { ...input, ...options }
  window.dispatchEvent(new CustomEvent('buhay:notify', { detail: { ...detail, session } }))
}

function confirmScoped(session, input, options = {}) {
  if (!feedbackReady(session)) return Promise.resolve(false)
  const detail = typeof input === 'string'
    ? { message: input, ...options }
    : { ...input, ...options }
  return new Promise(resolve => {
    window.dispatchEvent(new CustomEvent('buhay:confirm', {
      detail: {
        ...detail,
        session,
        // Even a callback kept by another component cannot approve a stale
        // confirmation after the originating auth generation has ended.
        resolve: answer => resolve(Boolean(answer && isCurrentAppFeedbackSession(session))),
      },
    }))
  })
}

function confirmDeleteScoped(session, name = 'this item') {
  const label = String(name || 'this item').trim() || 'this item'
  return confirmScoped(session, {
    title: `Delete ${label}?`,
    message: 'You can undo this for a few seconds after it is deleted.',
    confirmLabel: 'Delete',
    cancelLabel: 'Cancel',
    tone: 'danger',
  })
}

// Capture at component render or at async operation start, not after its
// await. Old A callbacks never adopt B's session (including A -> B -> A).
export function createAccountFeedback(uid) {
  const session = activeSession.uid === (uid ?? null) ? activeSession : null
  return {
    notifyApp: (input, options) => notifyScoped(session, input, options),
    confirmApp: (input, options) => confirmScoped(session, input, options),
    confirmDeleteApp: name => confirmDeleteScoped(session, name),
  }
}

// For immediate, account-independent notifications only. Async account work
// must use createAccountFeedback() before awaiting its first operation.
export function notifyApp(input, options) { notifyScoped(activeSession, input, options) }
export function confirmApp(input, options) { return confirmScoped(activeSession, input, options) }
export function confirmDeleteApp(name) { return confirmDeleteScoped(activeSession, name) }
