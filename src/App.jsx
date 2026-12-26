import { useEffect, useState, createContext, useContext, lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { auth, db } from './lib/firebase'
import { doc, onSnapshot } from 'firebase/firestore'
import { PageLoader } from './components/Loading'
import AppFeedback from './components/AppFeedback'
import ErrorBoundary from './components/ErrorBoundary'
import { beginAppFeedbackSession, getAppFeedbackSession } from './lib/appFeedback'
import { createUidGenerationGuard } from './lib/accountHydration'
import { getAccountDeletionState, subscribeAccountDeletion } from './lib/accountDeletion'
import { discardUnownedCryptoCache } from './lib/crypto'
import { withOfflineQueueLogout, forgetOfflineDeviceTrustOnSessionChange } from './lib/offlineQueue'

function safeLazy(importFn) {
  return lazy(() => {
    const key = 'buhay_chunk_reload_count'
    return importFn()
      .then(mod => {
        if (typeof window !== 'undefined') sessionStorage.removeItem(key)
        return mod
      })
      .catch(error => {
        console.warn('Failed to load dynamic chunk, reloading app...', error)
        if (typeof window !== 'undefined') {
          const count = Number(sessionStorage.getItem(key) || 0)
          if (count < 2) {
            sessionStorage.setItem(key, String(count + 1))
            window.location.reload()
          }
        }
        return {
          default: () => (
            <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--bg, #09090b)', color: 'var(--text, #fafafa)', fontFamily: 'var(--font-body, sans-serif)', textAlign: 'center' }}>
              <div style={{ display: 'grid', gap: 12, maxWidth: 320 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>App update available</div>
                <div style={{ fontSize: 13, color: 'var(--text2, #a1a1aa)' }}>A new version was deployed. Tap below to reload.</div>
                <button
                  type="button"
                  onClick={() => {
                    sessionStorage.removeItem(key)
                    window.location.reload()
                  }}
                  style={{ height: 44, padding: '0 18px', borderRadius: 8, border: 'none', background: 'var(--accent, #fafafa)', color: 'var(--accent-contrast, #09090b)', fontWeight: 600, cursor: 'pointer' }}
                >
                  Reload App
                </button>
              </div>
            </div>
          ),
        }
      })
  })
}

// Lazy-loaded route components for performance code-splitting with reload recovery
const LandingPage = safeLazy(() => import('./pages/LandingPage'))
const AuthScreen = safeLazy(() => import('./pages/AuthScreen'))
const AppShell = safeLazy(() => import('./pages/AppShell'))
const Onboarding = safeLazy(() => import('./pages/Onboarding'))
const PrivacyPolicy = safeLazy(() => import('./pages/PrivacyPolicy'))
const TermsPage = safeLazy(() => import('./pages/TermsPage'))

const AUTH_FLASH_KEY = 'buhay_auth_flash'

/**
 * Consumes the temporary authentication message/alert flash data.
 * Useful for displaying success notifications immediately after redirection.
 * @returns {Object|null}
 */
function consumeAuthFlash() {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(AUTH_FLASH_KEY)
    if (!raw) return null
    window.sessionStorage.removeItem(AUTH_FLASH_KEY)
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * Custom hook to subscribe to authentication state transitions.
 * Queries Firestore users/{uid}/profile/main to check if the user profile exists.
 * @returns {{ready: boolean, user: import('firebase/auth').User|null, isNew: boolean}}
 */
const AUTH_LOADING = { ready: false, user: null, isNew: false, profileError: false, deletionPending: false }

function useAuth() {
  const [state, setState] = useState(AUTH_LOADING)
  const [feedbackSession, setFeedbackSession] = useState(getAppFeedbackSession)
  const [, setDeletionRevision] = useState(0)
  useEffect(() => subscribeAccountDeletion(() => setDeletionRevision(revision => revision + 1)), [])

  useEffect(() => {
    let unsubProfile = null
    let previousUid = auth.currentUser?.uid ?? null
    let observedAuth = false
    const guard = createUidGenerationGuard(() => auth.currentUser?.uid)
    const unsubAuth = onAuthStateChanged(auth, user => {
      const nextUid = user?.uid ?? null
      if ((auth.currentUser?.uid ?? null) !== nextUid) return
      // Reauthentication within the same account must not remount the active
      // recovery form or cancel its pending confirmation.
      if (observedAuth && previousUid === nextUid) return
      observedAuth = true
      const isCurrent = guard.begin(user?.uid)
      if (!isCurrent()) return
      setFeedbackSession(beginAppFeedbackSession(user?.uid))
      // Unmount the previous user's protected subtree immediately, not after
      // the next account's profile subscription eventually resolves.
      setState(user ? AUTH_LOADING : { ...AUTH_LOADING, ready: true })
      if (previousUid && previousUid !== nextUid) {
        // Cross-tab sign-out/account switches lose prior device consent, but
        // must not silently discard financial mutations that are still queued.
        try { forgetOfflineDeviceTrustOnSessionChange(previousUid) } catch {}
      }
      previousUid = nextUid
      if (unsubProfile) {
        unsubProfile()
        unsubProfile = null
      }
      if (!user) return
      unsubProfile = onSnapshot(doc(db, 'users', user.uid, 'profile', 'main'), { includeMetadataChanges: true }, snap => {
        if (!isCurrent()) return
        // An offline cache miss is not evidence that onboarding is required.
        const localDeletion = getAccountDeletionState(user.uid)
        if (!snap.exists() && snap.metadata.fromCache && localDeletion === 'idle') {
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setState(current => isCurrent() ? { ...AUTH_LOADING, ready: true, user, profileError: true } : current)
          }
          return
        }
        setState(current => {
          if (!isCurrent()) return current
          const deletionPending = snap.exists()
            ? snap.data()?.deletionPending === true
            : localDeletion !== 'idle' || (current.user?.uid === user.uid && current.deletionPending)
          return { ready: true, user, isNew: !snap.exists() && !deletionPending, profileError: false, deletionPending }
        })
      }, () => {
        if (!isCurrent()) return
        setState(current => isCurrent() ? { ...AUTH_LOADING, ready: true, user, profileError: true, deletionPending: current.user?.uid === user.uid && current.deletionPending } : current)
      })
    })
    return () => {
      guard.close()
      unsubAuth()
      if (unsubProfile) unsubProfile()
    }
  }, [])

  // Defensive render-time check as async auth events may be batched by React.
  const currentState = state.user && state.user.uid !== auth.currentUser?.uid ? AUTH_LOADING : state
  const localDeletion = currentState.user ? getAccountDeletionState(currentState.user.uid) : 'idle'
  const deletionRecovery = localDeletion !== 'idle' ? localDeletion : (currentState.deletionPending ? 'needs-retry' : 'idle')
  return {
    ...currentState,
    isNew: deletionRecovery === 'idle' && currentState.isNew,
    profileError: deletionRecovery === 'idle' && currentState.profileError,
    feedbackSession, deletionRecovery,
  }
}

function AccountUnavailable({ user }) {
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  async function logout() {
    if (loggingOut || !user?.uid || auth.currentUser?.uid !== user.uid) return
    setLoggingOut(true)
    setLogoutError('')
    try {
      await withOfflineQueueLogout(user.uid, [], () => {
        if (auth.currentUser?.uid !== user.uid) throw new Error('Account changed during logout.')
        return signOut(auth)
      })
    } catch {
      setLogoutError('Could not log out. Please try again.')
    } finally {
      setLoggingOut(false)
    }
  }
  return (
    <div role="alert" style={{ padding: 24, textAlign: 'center' }}>
      <h1>Could not load your account</h1>
      <p>Your account data will stay hidden until we can verify it. Check your connection and try again.</p>
      <button type="button" disabled={loggingOut} onClick={() => window.location.reload()}>Try again</button>
      <button type="button" disabled={loggingOut} onClick={logout}>{loggingOut ? 'Logging out...' : 'Log out'}</button>
      {logoutError && <p>{logoutError}</p>}
    </div>
  )
}

// Global Context to avoid duplicate onAuthStateChanged subscriptions and Firestore calls across route mounts
const AuthContext = createContext(AUTH_LOADING)

/**
 * Route guard component for handling authentication page views (login, signup).
 * Extracts and forwards landing page routing state (startSpace intent) on login redirect.
 */
function AuthRoute() {
  const navigate = useNavigate()
  const location = useLocation()
  const { ready, user, isNew, profileError } = useContext(AuthContext)
  const [flash, setFlash] = useState({ uid: null, value: null })
  const flashReady = Boolean(user && flash.uid === user.uid)
  const authFlash = flashReady ? flash.value : null

  useEffect(() => {
    if (!ready || !user || profileError) {
      setFlash({ uid: null, value: null })
      return
    }
    setFlash({ uid: user.uid, value: consumeAuthFlash() })
  }, [ready, user?.uid, profileError])

  useEffect(() => {
    if (ready && user && !isNew && !profileError && flashReady) {
      navigate('/app', { replace: true, state: location.state })
    }
  }, [ready, user, isNew, profileError, flashReady, navigate, location.state])

  if (ready && profileError) return <AccountUnavailable user={user} />
  if (!ready || (user && !flashReady)) return <PageLoader />
  if (user && isNew) {
    return (
      <Onboarding
        key={user.uid}
        user={user}
        notice={authFlash?.message || ''}
        onDone={() => navigate('/app', { replace: true, state: location.state })}
      />
    )
  }
  if (user) {
    return (
      <PageLoader
        title={authFlash?.title || 'Buhay'}
        message={authFlash?.message || 'Opening your account...'}
      />
    )
  }
  return <AuthScreen />
}

/**
 * Route guard component for protecting app shell views.
 * Restricts access to authenticated users and retains onboarding state if a user is redirected.
 */
function ProtectedRoute() {
  const navigate = useNavigate()
  const location = useLocation()
  const { ready, user, isNew, profileError, deletionRecovery } = useContext(AuthContext)

  useEffect(() => {
    if (ready && !user) {
      navigate('/login', { replace: true, state: location.state })
    }
  }, [ready, user, navigate, location.state])

  if (!ready) return <PageLoader />
  if (profileError) return <AccountUnavailable user={user} />
  if (!user) return <PageLoader message="Redirecting to login..." />
  if (isNew) {
    return (
      <Onboarding
        key={user.uid}
        user={user}
        onDone={() => navigate('/app', { replace: true, state: location.state })}
      />
    )
  }
  return <AppShell key={user.uid} user={user} deletionRecovery={deletionRecovery} />
}

export default function App() {
  const authState = useAuth()
  useEffect(() => {
    try { discardUnownedCryptoCache(window.localStorage) } catch {}
  }, [])

  return (
    <ErrorBoundary>
      <AuthContext.Provider value={authState}>
        <Suspense fallback={<PageLoader message="Loading..." />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthRoute />} />
            <Route path="/signup" element={<AuthRoute />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/app" element={<ProtectedRoute />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        <AppFeedback key={authState.feedbackSession.generation} sessionToken={authState.feedbackSession} recoveryOnly={authState.deletionRecovery !== 'idle'} />
      </AuthContext.Provider>
    </ErrorBoundary>
  )
}
