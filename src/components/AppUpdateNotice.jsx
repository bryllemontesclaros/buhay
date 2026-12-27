import { useEffect, useState } from 'react'
import styles from './AppUpdateNotice.module.css'

// Never force activation or reload a tab with unsaved/in-flight writes.
export default function AppUpdateNotice() {
  const [ready, setReady] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    let active = true
    let registration
    let watchedWorker
    const checkWaiting = () => {
      if (active && registration?.waiting && navigator.serviceWorker.controller) setReady(true)
    }
    const watchWorker = () => {
      watchedWorker?.removeEventListener('statechange', checkWaiting)
      watchedWorker = registration?.installing
      watchedWorker?.addEventListener('statechange', checkWaiting)
      checkWaiting()
    }
    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js')
        if (!active) return
        registration = reg
        registration.addEventListener('updatefound', watchWorker)
        watchWorker()
        registration.update().catch(() => {})
      } catch {}
    }
    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
    return () => {
      active = false
      window.removeEventListener('load', register)
      registration?.removeEventListener('updatefound', watchWorker)
      watchedWorker?.removeEventListener('statechange', checkWaiting)
    }
  }, [])
  if (!ready || dismissed) return null
  return (
    <aside className={styles.notice} aria-label="Buhay update" role="status">
      <div><strong>Update ready</strong><p>Finish saving your work on every Buhay tab, then close all tabs and reopen Buhay to update.</p></div>
      <button type="button" onClick={() => setDismissed(true)}>Later</button>
    </aside>
  )
}
