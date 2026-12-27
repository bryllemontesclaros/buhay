// All managed dialogs share one keyboard/focus stack.
export function getTabDestination(panel, items, active, backwards) {
  if (!items.length) return panel
  if (!items.includes(active)) return backwards ? items.at(-1) : items[0]
  if (backwards && active === items[0]) return items.at(-1)
  if (!backwards && active === items.at(-1)) return items[0]
  return null
}
export function createModalRegistry() {
  const entries = []
  return {
    push(entry) { entries.push(entry) },
    remove(entry) { const i = entries.indexOf(entry); if (i >= 0) entries.splice(i, 1) },
    top() { return entries.filter(entry => entry.panel?.isConnected !== false).at(-1) || null },
    last() { return entries.at(-1) || null },
    entries() { return [...entries] },
    count() { return entries.length },
    locksScroll() { return entries.some(entry => entry.lockScroll) },
  }
}
const registry = createModalRegistry()
const savedInert = new Map()
let savedOverflow = null, observer = null, listening = false, refreshing = false
export function hasActiveManagedModal() { return !!registry.top() }
export function isTopManagedModal(panel) { return registry.top()?.panel === panel }
function safeFocus(element) {
  if (!element?.isConnected || element.closest?.('[inert]') || element.getAttribute?.('aria-hidden') === 'true') return
  try { element.focus({ preventScroll: true }) } catch { element.focus?.() }
}
function focusableItems(panel) {
  return [...panel.querySelectorAll('a[href], button, textarea, input, select, [contenteditable="true"], [tabindex]')]
    .filter(el => !el.disabled && el.tabIndex >= 0 && !el.closest('[inert], [hidden], [aria-hidden="true"]') &&
      el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden')
}
function restoreInert() {
  for (const [element, hadInert] of savedInert) if (!hadInert) element.removeAttribute('inert')
  savedInert.clear()
}
function setInert(element) {
  if (!savedInert.has(element)) savedInert.set(element, element.hasAttribute('inert'))
  element.setAttribute('inert', '')
}
function refreshBackground() {
  if (refreshing) return
  refreshing = true
  try {
    restoreInert()
    const top = registry.top()
    // Harmonize conflicting responsive z-index values, below the toast rail.
    registry.entries().forEach((entry, index) => {
      if (entry.overlay) entry.overlay.style.zIndex = String(120000 + index)
    })
    if (top) {
      let path = top.panel.parentElement || top.panel
      while (path && path !== document.body) {
        const parent = path.parentElement
        if (!parent) break
        for (const sibling of parent.children) {
          if (sibling === path || (sibling.matches('[role="status"][aria-live]') && !sibling.querySelector('button, a[href], input, select, textarea, [tabindex]'))) continue
          setInert(sibling)
        }
        path = parent
      }
    }
    if (registry.locksScroll()) {
      if (savedOverflow === null) savedOverflow = [document.body.style.overflow, document.documentElement.style.overflow]
      document.body.style.overflow = 'hidden'
      document.documentElement.style.overflow = 'hidden'
    } else if (savedOverflow !== null) {
      document.body.style.overflow = savedOverflow[0]
      document.documentElement.style.overflow = savedOverflow[1]
      savedOverflow = null
    }
  } finally { refreshing = false }
}
function keyDown(event) {
  const top = registry.top()
  if (!top) return
  if (event.key === 'Escape') {
    // A saving/recovery dialog still owns Escape, even when not dismissible.
    event.preventDefault()
    event.stopImmediatePropagation()
    if (top.options().closeOnEscape !== false) top.options().onClose?.()
    return
  }
  if (event.key !== 'Tab') return
  event.stopImmediatePropagation()
  const destination = getTabDestination(top.panel, focusableItems(top.panel), document.activeElement, event.shiftKey)
  if (destination) { event.preventDefault(); safeFocus(destination) }
}
export function registerManagedModal(panel, options) {
  const initial = options()
  const previous = initial.returnFocusRef?.current || document.activeElement
  const overlay = panel.parentElement
  const originalZIndex = overlay?.style.zIndex || ''
  const entry = { panel, overlay, options, lockScroll: initial.lockScroll !== false }
  registry.push(entry)
  if (!listening) {
    window.addEventListener('keydown', keyDown, true)
    observer = new MutationObserver(refreshBackground)
    observer.observe(document.body, { childList: true })
    listening = true
  }
  refreshBackground()
  panel.scrollTop = 0
  const preferred = initial.initialFocusRef?.current || panel.querySelector('[data-autofocus], [autofocus]')
  if (preferred) safeFocus(preferred)
  else if (!panel.contains(document.activeElement)) safeFocus(panel)
  return () => {
    const wasTop = registry.last() === entry
    registry.remove(entry)
    if (overlay) overlay.style.zIndex = originalZIndex
    refreshBackground()
    if (!registry.count() && listening) {
      window.removeEventListener('keydown', keyDown, true)
      observer?.disconnect()
      observer = null
      listening = false
    }
    if (wasTop) {
      const next = registry.top()
      if (previous?.isConnected && (!next || next.panel.contains(previous))) safeFocus(previous)
      else if (next) safeFocus(next.panel)
    }
  }
}
