export function notifyApp(input, options = {}) {
  if (typeof window === 'undefined') return

  const detail = typeof input === 'string'
    ? { message: input, ...options }
    : { ...input, ...options }

  if (!window.__buhayFeedbackReady) {
    console.warn(detail.message || detail.title || 'Buhay needs your attention.')
    return
  }

  window.dispatchEvent(new CustomEvent('buhay:notify', { detail }))
}

export function confirmApp(input, options = {}) {
  if (typeof window === 'undefined') return Promise.resolve(false)

  const detail = typeof input === 'string'
    ? { message: input, ...options }
    : { ...input, ...options }

  if (!window.__buhayFeedbackReady) {
    console.warn(detail.message || detail.title || 'Confirmation requested before feedback UI was ready.')
    return Promise.resolve(false)
  }

  return new Promise(resolve => {
    window.dispatchEvent(new CustomEvent('buhay:confirm', {
      detail: {
        ...detail,
        resolve,
      },
    }))
  })
}

export function confirmDeleteApp(name = 'this item') {
  const label = String(name || 'this item').trim() || 'this item'
  return confirmApp({
    title: `Delete ${label}?`,
    message: 'You can undo this for a few seconds after it is deleted.',
    confirmLabel: 'Delete',
    cancelLabel: 'Cancel',
    tone: 'danger',
  })
}
