import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import BrandLogo from '../components/BrandLogo'
import { signOut } from 'firebase/auth'
import { auth, getVerificationEmailErrorMessage, sendVerificationEmailSafe } from '../lib/firebase'
import { fsSetProfile, fsSyncDueLinkedTransactions, listenCol, listenProfile } from '../lib/firestore'
import { processOfflineQueue, withOfflineQueueLogout } from '../lib/offlineQueue'
import { ACCOUNT_DATA_COLLECTIONS, applyAccountSnapshot, createAccountHydration, createUidGenerationGuard, isAccountHydrated } from '../lib/accountHydration'
import { PageLoader } from '../components/Loading'
import { getInitials, getCurrencySymbol, today, playTick } from '../lib/utils'
import { getReferenceRates } from '../lib/currencyRates'
import { createAccountFeedback } from '../lib/appFeedback'
import { isUnpaidBillBackedExpense } from '../lib/bills'
import { adaptLegacyFinanceData } from '../lib/ledgerAdapter'
import { resolveFinancePage } from '../lib/financeNavigation'
import { getProjectedLedgerForMonth } from '../lib/projectedLedger'
import { safeScrollIntoView } from '../lib/ui'
import Calendar from './Calendar'
import Settings from './Settings'
import { QuickAddModal } from '../components/modals/QuickAddModal'
import History from './History'
import { SettingsModal } from '../components/modals/SettingsModal'
import ErrorBoundary from '../components/ErrorBoundary'
import AccountsAndDebts from './AccountsAndDebts'
import SavingsAndBudget from './SavingsAndBudget'
import HistoryAndInsights from './HistoryAndInsights'
import { ChangelogModal } from '../components/modals/ChangelogModal'
import { LATEST_RELEASE } from '../releaseNotes'
import Recurring from './Recurring'
import { Button } from '../components/ui/Button'
import {
  findPresetByLabel,
  getDefaultTransactionDraft,
  sanitizeTransactionCategory,
  sanitizeTransactionSubcategory,
} from '../lib/transactionOptions'
import { consumeStartSpaceIntent } from '../lib/startIntent'
import { useTheme } from '../lib/theme.jsx'
import NotificationBell from '../components/NotificationBell'
import GuidedTour from '../components/GuidedTour'
import { triggerHaptic, playHapticTick } from '../lib/gestures'
import styles from './AppShell.module.css'

function safeLazy(importFn) {
  return lazy(() => {
    return importFn().catch(error => {
      console.warn('Failed to load dynamic chunk, reloading...', error)
      if (typeof window !== 'undefined') {
        window.location.reload()
      }
      return { default: () => null }
    })
  })
}


class PageErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, info) {
    console.error('Buhay page failed to render', error, info)
    this.setState({ error, info })
  }

  render() {
    if (!this.state.hasError) return this.props.children

    return (
      <div
        role="alert"
        style={{
          border: '1px solid color-mix(in srgb, var(--glass-border) 70%, var(--border))',
          borderRadius: 28,
          background: 'linear-gradient(180deg, color-mix(in srgb, var(--glass-2) 78%, var(--surface) 22%), color-mix(in srgb, var(--surface) 92%, transparent 8%))',
          boxShadow: 'var(--glass-shadow-soft)',
          color: 'var(--text)',
          padding: 24,
        }}
      >
        <div style={{ color: 'var(--accent)', fontSize: 11, fontWeight: 800, letterSpacing: 0.9, textTransform: 'uppercase' }}>Page recovered</div>
        <h2 style={{ margin: '8px 0 8px', fontFamily: 'var(--font-display)', fontSize: 34, letterSpacing: '-0.05em', lineHeight: 1 }}>This page hit a display issue.</h2>
        <p style={{ margin: 0, color: 'var(--text2)', maxWidth: 560, lineHeight: 1.55 }}>
          Buhay is still running. Go back Home, then try opening the page again.
        </p>
        {this.state.error && (
          <pre style={{ marginTop: 14, padding: 12, background: 'rgba(0,0,0,0.4)', border: '1px solid rgba(255,69,58,0.3)', borderRadius: 12, fontSize: 12, color: '#ff453a', overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
            {String(this.state.error)}
            {'\n'}
            {this.state.error.stack}
          </pre>
        )}
        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button
            type="button"
            onClick={this.props.onRecover}
            style={{
              minHeight: 44,
              border: '1px solid color-mix(in srgb, var(--accent) 38%, var(--glass-border))',
              borderRadius: 16,
              background: 'color-mix(in srgb, var(--accent) 18%, var(--glass-1))',
              color: 'var(--text)',
              cursor: 'pointer',
              fontFamily: 'var(--font-body)',
              fontWeight: 800,
              padding: '10px 16px',
            }}
          >
            Back to Home
          </button>
          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined') {
                if ('caches' in window) {
                  caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k)))).finally(() => {
                    window.location.reload()
                  })
                } else {
                  window.location.reload()
                }
              }
            }}
            style={{
              minHeight: 44,
              border: '1px solid var(--border)',
              borderRadius: 16,
              background: 'var(--surface2)',
              color: 'var(--text)',
              cursor: 'pointer',
              fontFamily: 'var(--font-body)',
              fontWeight: 800,
              padding: '10px 16px',
            }}
          >
            Reload App
          </button>
        </div>
      </div>
    )
  }
}

function PageLoading() {
  return (
    <div
      role="status"
      style={{
        border: '1px solid color-mix(in srgb, var(--glass-border) 70%, var(--border))',
        borderRadius: 28,
        background: 'color-mix(in srgb, var(--glass-1) 76%, var(--surface) 24%)',
        color: 'var(--text2)',
        padding: 24,
      }}
    >
      Opening page...
    </div>
  )
}

const NAV_ICONS = {
  dashboard: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="7" height="7" rx="1.5"/>
      <rect x="14" y="3" width="7" height="7" rx="1.5"/>
      <rect x="3" y="14" width="7" height="7" rx="1.5"/>
      <rect x="14" y="14" width="7" height="7" rx="1.5"/>
    </svg>
  ),
  finance: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="6" width="18" height="12" rx="3"/>
      <path d="M16 10h2.5a1.5 1.5 0 0 1 0 3H16a1.5 1.5 0 0 1 0-3Z"/>
      <path d="M6 9h5"/>
    </svg>
  ),
  home: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 11.5 12 4l8 7.5"/>
      <path d="M6.5 10.5V20h11v-9.5"/>
      <path d="M9.5 20v-5h5v5"/>
    </svg>
  ),
  calendar: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
    </svg>
  ),
  breakdown: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3a9 9 0 1 1-9 9h9z"/>
      <path d="M12 3a9 9 0 0 1 9 9h-9z"/>
    </svg>
  ),
  budget: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9"/>
      <circle cx="12" cy="12" r="3"/>
      <line x1="12" y1="3" x2="12" y2="5"/>
      <line x1="21" y1="12" x2="19" y2="12"/>
      <line x1="12" y1="21" x2="12" y2="19"/>
      <line x1="3" y1="12" x2="5" y2="12"/>
    </svg>
  ),
  bills: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 3.5h10a2 2 0 0 1 2 2V21l-3-1.8-3 1.8-3-1.8L7 21V5.5a2 2 0 0 1 2-2Z"/>
      <path d="M10 8h6"/>
      <path d="M10 12h6"/>
      <path d="M10 16h3"/>
    </svg>
  ),
  savings: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l2.8 5.7 6.2.9-4.5 4.3 1 6.1L12 17l-5.5 3 1-6.1L3 9.6l6.2-.9L12 3z"/>
    </svg>
  ),
  debts: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 17 13.5 8.5 8.5 13.5 2 7"/>
      <polyline points="16 17 22 17 22 11"/>
    </svg>
  ),
  portfolio: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 19V5"/>
      <path d="M4 19h16"/>
      <path d="m7 15 3-4 3 2 5-7"/>
      <path d="M16 6h2.5V8.5"/>
    </svg>
  ),
  accounts: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="5" width="19" height="14" rx="3"/><line x1="2.5" y1="10" x2="21.5" y2="10"/><line x1="16" y1="15" x2="18.5" y2="15"/>
    </svg>
  ),
  settings: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
    </svg>
  ),
  receipts: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 3.5h10.5A2.5 2.5 0 0 1 19 6v14l-2.5-1.5L14 20l-2.5-1.5L9 20l-2.5-1.5L4 20V6a2.5 2.5 0 0 1 2-2.45z"/>
      <path d="M8 8h7"/>
      <path d="M8 12h8"/>
      <path d="M8 16h5"/>
    </svg>
  ),
  more: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>
    </svg>
  ),
  history: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4v5h5"/>
      <path d="M3.5 13a8.5 8.5 0 1 0 2.5-6l-3 2"/>
      <path d="M12 8v4l2.5 2.5"/>
    </svg>
  ),

  overview: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 12h4l2-6 4 12 2-6h4"/>
      <path d="M5 20h14"/>
    </svg>
  ),








  today: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4"/>
      <path d="M12 2v2"/>
      <path d="M12 20v2"/>
      <path d="m4.93 4.93 1.41 1.41"/>
      <path d="m17.66 17.66 1.41 1.41"/>
      <path d="M2 12h2"/>
      <path d="M20 12h2"/>
      <path d="m6.34 17.66-1.41 1.41"/>
      <path d="m19.07 4.93-1.41 1.41"/>
    </svg>
  ),



  insights: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 19V5"/>
      <path d="M4 19h16"/>
      <path d="m7 15 3-4 3 2 5-7"/>
      <path d="M18 6h2v2"/>
    </svg>
  ),
}

const STREAK_MILESTONES = [3, 7, 14]

const APP_SPACES = [
  { id: 'buhay', label: 'Buhay', meta: 'Finance', iconKey: 'finance', cue: 'Money clarity' },
]

const DEFAULT_SPACE_PAGES = {
  buhay: 'calendar',
}

export default function AppShell({ user, deletionRecovery = 'idle' }) {
  const deletionOnly = deletionRecovery !== 'idle'
  const { notifyApp } = createAccountFeedback(user?.uid)
  const [activeSpace, setActiveSpace] = useState('buhay')
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [page, setPage] = useState(DEFAULT_SPACE_PAGES.buhay)
  const [routeSubTab, setRouteSubTab] = useState('')

  const [accountState, setAccountState] = useState(() => createAccountHydration(user.uid))
  const activeAccountState = accountState.uid === user.uid ? accountState : createAccountHydration(user.uid)
  const { data, profile } = activeAccountState
  const accountReady = isAccountHydrated(activeAccountState, user.uid)
  const [quickAddSheet, setQuickAddSheet] = useState({ open: false, mode: 'manual', type: 'expense', initialEntry: null })
  const [spaceActionRequest, setSpaceActionRequest] = useState(null)
  const [buhayActionRequest, setBuhayActionRequest] = useState(null)

  const [mobileNavMenuOpen, setMobileNavMenuOpen] = useState(false)
  const mobileMoreSheetRef = useRef(null)
  const mobileMoreLastFocusRef = useRef(null)
  const [collapsedSections, setCollapsedSections] = useState({ 'More tools': true })
  const [workspaceDropdownOpen, setWorkspaceDropdownOpen] = useState(false)
  const [calendarQuickAddDate, setCalendarQuickAddDate] = useState('')
  const [emailVerified, setEmailVerified] = useState(() => Boolean(auth.currentUser?.emailVerified || user?.emailVerified))
  const [verifyBannerMsg, setVerifyBannerMsg] = useState({ text: '', ok: false })
  const [verifySending, setVerifySending] = useState(false)
  const quickAddFocusProxyRef = useRef(null)
  const [syncIssue, setSyncIssue] = useState(null)
  const logoutBusyRef = useRef(false)
  const [logoutBusy, setLogoutBusy] = useState(false)
  const [billPaymentTarget, setBillPaymentTarget] = useState(null)
  const [debtPaymentTarget, setDebtPaymentTarget] = useState(null)
  const [chromeMode, setChromeMode] = useState({ compact: false, hidden: false })
  const [exchangeRates, setExchangeRates] = useState(null)
  const syncingDueTransactionsRef = useRef(false)
  const preferredSpaceAppliedRef = useRef(false)
  const mainRef = useRef(null)
  const lastMainScrollRef = useRef(0)
  const previousVisiblePageRef = useRef(null)
  const [changelogData, setChangelogData] = useState(null)
  const [activeTour, setActiveTour] = useState(null)
  const autoTriggeredRef = useRef({ buhay: false })


  // Auto-trigger tour if user enters a space for the first time after registering
  useEffect(() => {
    if (deletionOnly || !accountReady || !profile || Object.keys(profile).length === 0) return
    
    // Only auto-trigger if they recently finished registration onboarding in this session
    const justRegistered = sessionStorage.getItem('just_registered') === 'true'
    if (!justRegistered) return

    const completedFlag = profile.hasCompletedBuhayTour


    if ((completedFlag === undefined || completedFlag === false) && !autoTriggeredRef.current[activeSpace]) {
      autoTriggeredRef.current[activeSpace] = true
      setActiveTour(activeSpace)
    }
  }, [activeSpace, profile, accountReady, deletionOnly])

  const handleFinishTour = async () => {
    const field = 'hasCompletedBuhayTour'

    
    try {
      await fsSetProfile(user.uid, { [field]: true })
    } catch (err) {
      console.error('Failed to save tour status', err)
    }
    setActiveTour(null)
  }

  const handleTourTabChange = (tabName) => {
    navigateToFinancePage(tabName)
  }

  const getActiveTourTab = () => {
    return page
  }


  useEffect(() => {
    try {
      if (LATEST_RELEASE) {
        const lastSeen = localStorage.getItem('buhay_last_release')
        if (lastSeen !== LATEST_RELEASE.id) {
          setChangelogData({ hash: LATEST_RELEASE.id, notes: LATEST_RELEASE.notes })
        }
      }
    } catch (e) {}
  }, [])

  function dismissChangelog() {
    if (changelogData) {
      localStorage.setItem('buhay_last_release', changelogData.hash)
      setChangelogData(null)
    }
  }



  async function handleLogout() {
    if (logoutBusyRef.current || auth.currentUser?.uid !== user.uid) return
    logoutBusyRef.current = true
    setLogoutBusy(true)
    try {
      await withOfflineQueueLogout(user.uid, data.accounts, () => {
        if (auth.currentUser?.uid !== user.uid) throw new Error('Account changed during logout.')
        return signOut(auth)
      })
    } catch {
      notifyApp({ title: 'Could not log out', message: 'Please try again.', tone: 'error' })
    } finally {
      logoutBusyRef.current = false
      setLogoutBusy(false)
    }
  }

  useEffect(() => {
    if (deletionOnly || !user?.uid) return undefined
    const uid = user.uid
    const guard = createUidGenerationGuard(() => auth.currentUser?.uid)
    const isCurrent = guard.begin(uid)
    preferredSpaceAppliedRef.current = false
    setAccountState(createAccountHydration(uid))
    setSyncIssue(null)
    const receive = (key, value) => {
      if (!isCurrent()) return
      setAccountState(current => isCurrent() ? applyAccountSnapshot(current, uid, key, value) : current)
    }
    const fail = key => {
      if (!isCurrent()) return
      console.warn(`Buhay sync failed for ${key}.`)
      setSyncIssue({ title: 'Sync needs a refresh', message: 'Some of your data could not update in real time. Check your connection, then refresh Buhay.' })
    }
    const unsubs = ACCOUNT_DATA_COLLECTIONS.map(key => listenCol(uid, key, rows => receive(key, rows), () => fail(key)))
    unsubs.push(listenProfile(uid, value => receive('profile', value), () => fail('profile')))
    return () => {
      guard.close()
      unsubs.forEach(unsub => unsub())
    }
  }, [user.uid, deletionOnly])

  useEffect(() => {
    if (deletionOnly || !accountReady || !user?.uid) return undefined
    const syncOfflineQueue = () => {
      if (auth.currentUser?.uid === user.uid) return processOfflineQueue(user.uid, data.accounts)
    }
    syncOfflineQueue()
    window.addEventListener('online', syncOfflineQueue)
    return () => window.removeEventListener('online', syncOfflineQueue)
  }, [user?.uid, accountReady, deletionOnly, data.accounts])

  useEffect(() => {
    if (!profile?.currency) return
    const base = String(profile.currency).toUpperCase()
    setExchangeRates(getReferenceRates(base))
  }, [profile?.currency])

  useEffect(() => {
    if (preferredSpaceAppliedRef.current) return
    preferredSpaceAppliedRef.current = true
    setActiveSpace('buhay')
  }, [profile?.preferredSpace])

  useEffect(() => {
    if (!user) return
    setActiveSpace('buhay')
  }, [user])




  useEffect(() => {
    function getPendingLinkedTransactions() {
      if (deletionOnly || !accountReady || !user?.uid || auth.currentUser?.uid !== user.uid || !data.accounts.length) return []
      return [
        ...data.income.map(tx => ({ ...tx, type: 'income' })),
        ...data.expenses.map(tx => ({ ...tx, type: 'expense' })),
        ...data.transfers.map(tx => ({ ...tx, type: 'transfer' })),
      ].filter(tx => !tx.accountBalanceApplied && (
        tx.type === 'transfer'
          ? tx.fromAccountId && tx.toAccountId
          : tx.accountBalanceLinked && tx.accountId
      ))
    }

    function attemptSync(reason = 'auto') {
      const pending = getPendingLinkedTransactions()
      if (!pending.length || syncingDueTransactionsRef.current) return

      syncingDueTransactionsRef.current = true
      fsSyncDueLinkedTransactions(user.uid, pending, data.accounts)
        .catch(error => {
          console.error('Buhay could not sync due linked transactions', error)
          setSyncIssue({
            title: 'Balance sync paused',
            message: 'Buhay could not apply some due linked transactions. Refresh, then check your account balances.',
          })
        })
        .finally(() => {
          syncingDueTransactionsRef.current = false
        })
    }

    // Primary path: any time transactions/accounts change, reconcile due linked entries.
    attemptSync('data-change')

    // Extra resilience: also reconcile when the app comes back into focus or connectivity returns.
    function handleVisibility() {
      if (document.visibilityState !== 'visible') return
      attemptSync('visibility')
    }
    function handleFocus() {
      attemptSync('focus')
    }
    function handleOnline() {
      attemptSync('online')
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus)
      window.addEventListener('online', handleOnline)
      document.addEventListener('visibilitychange', handleVisibility)
    }

    // Periodic check running every 60 seconds to auto-apply transactions on date boundary rollover
    const interval = setInterval(() => {
      attemptSync('timer')
    }, 60000)

    return () => {
      clearInterval(interval)
      if (typeof window === 'undefined') return
      window.removeEventListener('focus', handleFocus)
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [user, accountReady, deletionOnly, data.accounts, data.expenses, data.income, data.transfers])

  const symbol = getCurrencySymbol(profile.currency || 'PHP')
  const [privacyMode, setPrivacyMode] = useState(() => {
    try {
      return localStorage.getItem('buhay_privacy_mode') === 'true'
    } catch {
      return false
    }
  })

  function togglePrivacy() {
    setPrivacyMode(prev => {
      const next = !prev
      try {
        localStorage.setItem('buhay_privacy_mode', String(next))
      } catch {}
      return next
    })
  }

  const topBarTapRef = useRef(0)
  function handleTopBarTap(e) {
    if (e.target.closest('button, a, input, select')) return
    const now = Date.now()
    if (now - topBarTapRef.current < 300 && now - topBarTapRef.current > 40) {
      topBarTapRef.current = 0
      triggerHaptic('medium')
      playHapticTick(1050, 0.04)
      togglePrivacy()
    } else {
      topBarTapRef.current = now
    }
  }

  useEffect(() => {
    function handleKeydown(event) {
      if (event.key !== 'Escape') return
      setMobileNavMenuOpen(false)
      setQuickAddSheet(current => current.open ? { ...current, open: false } : current)
    }

    window.addEventListener('keydown', handleKeydown)
    return () => window.removeEventListener('keydown', handleKeydown)
  }, [])

  useEffect(() => {
    setMobileNavMenuOpen(false)
    if (page !== 'calendar') setCalendarQuickAddDate('')
  }, [page])



  const visiblePageKey = page


  useEffect(() => {
    if (previousVisiblePageRef.current == null) {
      previousVisiblePageRef.current = `${activeSpace}:${visiblePageKey}`
      return
    }

    const nextVisiblePage = `${activeSpace}:${visiblePageKey}`
    if (previousVisiblePageRef.current === nextVisiblePage) return
    previousVisiblePageRef.current = nextVisiblePage

    if (typeof window === 'undefined') return
    if (!window.matchMedia('(max-width: 1024px)').matches) return

    window.requestAnimationFrame(() => {
      safeScrollIntoView(mainRef.current, { behavior: 'smooth', block: 'start' })
    })
  }, [activeSpace, visiblePageKey])

  useEffect(() => {
    const node = mainRef.current
    if (!node || typeof window === 'undefined') return undefined

    let frameId = 0
    const handleScroll = () => {
      if (frameId) return
      frameId = window.requestAnimationFrame(() => {
        frameId = 0
        const nextTop = node.scrollTop || 0
        const delta = nextTop - lastMainScrollRef.current
        lastMainScrollRef.current = nextTop
        const isMobile = window.matchMedia('(max-width: 1024px)').matches

        setChromeMode(current => {
          const compact = nextTop > 28
          const hidden = isMobile
            ? false
            : nextTop < 96
              ? false
              : delta > 8
                ? true
                : delta < -8
                  ? false
                  : current.hidden

          if (current.compact === compact && current.hidden === hidden) return current
          return { compact, hidden }
        })
      })
    }

    node.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      node.removeEventListener('scroll', handleScroll)
      if (frameId) window.cancelAnimationFrame(frameId)
    }
  }, [activeSpace, visiblePageKey])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const prevHtmlOverflow = document.documentElement.style.overflow
    const prevBodyOverflow = document.body.style.overflow
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehavior
    const prevBodyOverscroll = document.body.style.overscrollBehavior
    const prevHtmlPosition = document.documentElement.style.position
    const prevBodyPosition = document.body.style.position

    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overscrollBehavior = 'none'
    document.body.style.overscrollBehavior = 'none'
    document.documentElement.style.position = 'fixed'
    document.body.style.position = 'fixed'
    document.documentElement.style.inset = '0'
    document.body.style.inset = '0'
    document.documentElement.style.width = '100%'
    document.body.style.width = '100%'
    document.documentElement.style.height = '100%'
    document.body.style.height = '100%'

    const resetViewport = () => {
      if (typeof window !== 'undefined') {
        window.scrollTo(0, 0)
        if (document.documentElement) document.documentElement.scrollTop = 0
        if (document.body) document.body.scrollTop = 0
      }
    }

    resetViewport()

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        resetViewport()
        window.requestAnimationFrame(resetViewport)
        setTimeout(resetViewport, 60)
        setTimeout(resetViewport, 180)
      }
    }

    const handleScroll = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0)
      }
    }

    window.addEventListener('pageshow', resetViewport)
    window.addEventListener('focus', resetViewport)
    window.addEventListener('scroll', handleScroll, { passive: true })
    document.addEventListener('visibilitychange', handleVisibility)

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', resetViewport)
    }

    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow
      document.body.style.overflow = prevBodyOverflow
      document.documentElement.style.overscrollBehavior = prevHtmlOverscroll
      document.body.style.overscrollBehavior = prevBodyOverscroll
      document.documentElement.style.position = prevHtmlPosition
      document.body.style.position = prevBodyPosition
      document.documentElement.style.inset = ''
      document.body.style.inset = ''
      document.documentElement.style.width = ''
      document.body.style.width = ''
      document.documentElement.style.height = ''
      document.body.style.height = ''

      window.removeEventListener('pageshow', resetViewport)
      window.removeEventListener('focus', resetViewport)
      window.removeEventListener('scroll', handleScroll)
      document.removeEventListener('visibilitychange', handleVisibility)
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', resetViewport)
      }
    }
  }, [])

  useEffect(() => {
    setChromeMode({ compact: false, hidden: false })
    lastMainScrollRef.current = 0
    if (mainRef.current) {
      mainRef.current.scrollTop = 0
    }
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0)
      document.documentElement.scrollTop = 0
      document.body.scrollTop = 0
    }
  }, [activeSpace, visiblePageKey])

  useEffect(() => {
    const nextVerified = Boolean(auth.currentUser?.emailVerified || user?.emailVerified)
    setEmailVerified(nextVerified)
    if (nextVerified) setVerifyBannerMsg({ text: '', ok: false })
  }, [user])

  const nav = [
    { id: 'calendar', label: 'Calendar', iconKey: 'calendar', section: 'Finance' },
    { id: 'accounts', label: 'Accounts', iconKey: 'accounts', section: null },
    { id: 'recurring', label: 'Recurring', iconKey: 'bills', section: null },
    { id: 'history', label: 'History', iconKey: 'history', section: 'Review' },
  ]
  const buhayMoreNav = [
    { id: 'budget', label: 'Budgets', iconKey: 'budget', section: 'Planning' },
    { id: 'savings', label: 'Savings goals', iconKey: 'savings', section: 'Planning' },
    { id: 'debts', label: 'Debt & cards', iconKey: 'debts', section: 'Planning' },
    { id: 'crypto', label: 'Crypto portfolio', iconKey: 'portfolio', section: 'More tools' },
    { id: 'breakdown', label: 'Insights', iconKey: 'breakdown', section: 'More tools' },
  ]

  const financePages = {
    calendar: Calendar,
    settings: Settings,
    history: History,
    savings: SavingsAndBudget,
    debts: AccountsAndDebts,
    accounts: AccountsAndDebts,
    breakdown: HistoryAndInsights,
    budget: SavingsAndBudget,
    recurring: Recurring,
    bills: Recurring,
    subscriptions: Recurring,
  }
  const PageComponent = page === 'settings'
    ? Settings
    : financePages[page] || Calendar

  const activeSpaceConfig = APP_SPACES.find(space => space.id === activeSpace) || APP_SPACES[0]
  const isCalendarPage = page === 'calendar'
  const pageBoundaryKey = `${page}:main`

  const currentSidebarNav = [...nav, ...buhayMoreNav]

  const sidebarGroups = []
  currentSidebarNav.forEach(item => {
    const last = sidebarGroups[sidebarGroups.length - 1]
    if (item.section && (!last || last.section !== item.section)) {
      sidebarGroups.push({ section: item.section, items: [item] })
    } else if (last) {
      last.items.push(item)
    } else {
      sidebarGroups.push({ section: item.section || null, items: [item] })
    }
  })
  const currentNavItem = [...nav, ...buhayMoreNav].find(item => item.id === visiblePageKey) || nav[0]
  const activeWorkspaceLabel = activeSpaceConfig.label
  const financeBottomNav = [
    { id: 'calendar', label: 'Calendar', iconKey: 'calendar', space: 'buhay' },
    { id: 'accounts', label: 'Accounts', iconKey: 'accounts', space: 'buhay' },
    { id: 'recurring', label: 'Recurring', iconKey: 'bills', space: 'buhay' },
    { id: 'history', label: 'History', iconKey: 'history', space: 'buhay' },
  ]
  const bottomNav = financeBottomNav
  const financeMoreNav = buhayMoreNav.map(item => ({ ...item, space: 'buhay' }))
  const mobileMoreNav = [
    { id: 'history', label: 'History', iconKey: 'history', section: 'Review', space: 'buhay' },
    ...financeMoreNav,
    { id: 'settings', label: 'Settings', iconKey: 'settings', section: 'Settings', space: 'system' }
  ]
  const mobileMoreGroups = [
    { title: 'Planning', items: financeMoreNav.filter(n => n.section === 'Planning') },
    { title: 'More tools', items: financeMoreNav.filter(n => n.section === 'More tools') },
    { title: 'Settings', items: mobileMoreNav.filter(n => n.section === 'Settings') },
  ].filter(g => g.items.length)
  const mobileMoreTitle = 'More'
  const isMorePage = financeMoreNav.some(item => item.id === page)

  useEffect(() => {
    if (!mobileNavMenuOpen) return undefined
    mobileMoreLastFocusRef.current = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const sheet = mobileMoreSheetRef.current
    const focusable = sheet ? sheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') : []
    if (focusable.length) focusable[0].focus()
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setMobileNavMenuOpen(false)
      }
      if (event.key !== 'Tab' || !sheet) return
      const nodes = Array.from(sheet.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
      if (!nodes.length) return
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      if (mobileMoreLastFocusRef.current && typeof mobileMoreLastFocusRef.current.focus === 'function') {
        mobileMoreLastFocusRef.current.focus()
      }
    }
  }, [mobileNavMenuOpen])
  const shouldHideBottomNav = mobileNavMenuOpen || quickAddSheet.open
  const isBottomNavItemActive = item => (
    activeSpace === 'buhay' && page === item.id

  )

  // 1. Buhay Financial Pulse Status
  const buhayPulse = useMemo(() => {
    const accounts = data.accounts || []
    const budgets = data.budgets || []
    const todayStr = today()
    const viewYear = Number(todayStr.slice(0, 4))
    const viewMonth = Number(todayStr.slice(5, 7)) - 1
    const monthLedger = getProjectedLedgerForMonth(adaptLegacyFinanceData(data), viewYear, viewMonth, { anchorDate: todayStr })

    const monthExpenses = monthLedger.entries.filter(tx => (
      tx.type === 'expense'
      && tx.status === 'actual'
      && !isUnpaidBillBackedExpense(tx, data.bills || [])
    ))
    const monthIncomes = monthLedger.entries.filter(tx => tx.type === 'income' && tx.status === 'actual')
    const incomeTotal = monthIncomes.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0)
    const expenseTotal = monthExpenses.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0)
    const monthNet = incomeTotal - expenseTotal

    const savingsRate = incomeTotal <= 0 ? (expenseTotal > 0 ? -1 : 0) : monthNet / incomeTotal

    const spendingMap = {}
    monthExpenses.forEach(tx => {
      spendingMap[tx.cat] = (spendingMap[tx.cat] || 0) + (tx.amount || 0)
    })
    let exceededBudgetsCount = 0
    let warningBudgetsCount = 0
    budgets.forEach(b => {
      const spent = spendingMap[b.cat] || 0
      const pct = b.limit > 0 ? (spent / b.limit) * 100 : 0
      if (pct > 100) exceededBudgetsCount++
      else if (pct >= 80) warningBudgetsCount++
    })

    const unpaidBillsTotal = 0

    const liquidTotal = accounts
      .filter(account => ['Cash', 'Bank', 'E-wallet'].includes(account.type))
      .reduce((sum, account) => sum + (Number(account.balance) || 0), 0)

    let status = 'healthy'
    let color = '#00e676'
    let label = 'Healthy'

    if (savingsRate < 0.05 || (unpaidBillsTotal > 0 && liquidTotal < unpaidBillsTotal) || exceededBudgetsCount >= 3) {
      status = 'strained'
      color = '#ff3d00'
      label = 'Strained'
    } else if (savingsRate < 0.2 || exceededBudgetsCount > 0 || warningBudgetsCount > 0 || unpaidBillsTotal > 0) {
      status = 'caution'
      color = '#ffc107'
      label = 'Caution'
    }

    return { status, color, label }
  }, [data])


  const { theme, toggle: toggleTheme } = useTheme()
  // Keep the same layout + component styling in both light and dark.
  // The neo palette itself flips via `[data-theme="dark"] .neo` tokens in `index.css`.
  const neoEnabled = false

  function openSettings() {
    playTick()
    setIsSettingsOpen(true)
    setMobileNavMenuOpen(false)
    setWorkspaceDropdownOpen(false)
  }

  function openSpace(nextSpace) {
    setMobileNavMenuOpen(false)
    setWorkspaceDropdownOpen(false)
    setSpaceActionRequest(null)
    setBuhayActionRequest(null)
    setQuickAddSheet(current => current.open ? { ...current, open: false } : current)
    setActiveSpace('buhay')
    setRouteSubTab('')
    setPage(DEFAULT_SPACE_PAGES.buhay)
  }


  function handleDashboardNavigate(space, subPage) {
    playTick()
    setActiveSpace('buhay')
    setRouteSubTab('')
    setPage(subPage || 'calendar')
  }


  function handleBadgeClick(spaceId) {
    playTick()
    openSpace('buhay')
    setRouteSubTab('')
    setPage('breakdown')
  }


  function navigateToFinancePage(nextPage = DEFAULT_SPACE_PAGES.buhay) {
    const alias = resolveFinancePage(nextPage, DEFAULT_SPACE_PAGES.buhay)
    setActiveSpace('buhay')
    if (alias.page !== nextPage || alias.subTab) {
      setRouteSubTab(alias.subTab || '')
      setPage(alias.page)
      return
    }
    setRouteSubTab('')
    setPage(nextPage || DEFAULT_SPACE_PAGES.buhay)
  }

  function handleBottomNavSelect(item) {
    if (item.space === 'dashboard') {
      openSpace('dashboard')
      return
    }

    navigateToFinancePage(item.id || DEFAULT_SPACE_PAGES.buhay)
  }




  function toggleMobileNavMenu() {
    setMobileNavMenuOpen(current => !current)
  }

  function openQuickAdd(type) {
    setMobileNavMenuOpen(false)
    quickAddFocusProxyRef.current?.focus()
    flushSync(() => {
      setQuickAddSheet({ open: true, mode: 'manual', type, initialEntry: null })
    })
  }

  function openBuhayAction(type, payload = {}) {
    setMobileNavMenuOpen(false)
    setSpaceActionRequest(null)
    setBuhayActionRequest(null)
    if (type === 'pay-bill' && payload.billId) {
      navigateToFinancePage('bills')
      setBillPaymentTarget({ billId: payload.billId, at: Date.now() })
      return
    }
    if (type === 'goal-contribution' && payload.goalId) {
      navigateToFinancePage('savings')
      setBuhayActionRequest({ space: 'buhay', type, goalId: payload.goalId, token: Date.now() })
      return
    }
  }

  function handleSpaceActionHandled(token) {
    if (!token) return
    setSpaceActionRequest(current => (current?.token === token ? null : current))
  }

  function handleBuhayActionHandled(token) {
    if (!token) return
    setBuhayActionRequest(current => (current?.token === token ? null : current))
  }



  function closeQuickAdd() {
    setQuickAddSheet(current => ({ ...current, open: false, initialEntry: null }))
  }

  function handleQuickAddTypeChange(nextType) {
    setQuickAddSheet(current => (
      current.mode !== 'manual' || !current.open || current.type === nextType
        ? current
        : { ...current, type: nextType }
    ))
  }



  async function handleResendVerification() {
    const currentUser = auth.currentUser
    if (!currentUser?.email) return
    if (emailVerified) {
      setVerifyBannerMsg({ text: 'Your email is already verified.', ok: true })
      return
    }

    setVerifySending(true)
    try {
      await sendVerificationEmailSafe(currentUser)
      setVerifyBannerMsg({ text: `Verification email sent to ${currentUser.email}.`, ok: true })
    } catch (error) {
      setVerifyBannerMsg({ text: getVerificationEmailErrorMessage(error), ok: false })
    } finally {
      setVerifySending(false)
    }
  }

  function handleNotificationAction(alert) {
    const action = alert?.action || {}

    // Buhay (financial) navigation
    if (action.page) {
      navigateToFinancePage(action.page)
    }
    if (action.type === 'payBill' && action.billId) {
      setBillPaymentTarget({ billId: action.billId, at: Date.now() })
    }
    if (action.type === 'payDebt' && action.debtId) {
      setDebtPaymentTarget({ debtId: action.debtId, at: Date.now() })
    }
  }

  function handleCommandNavigate(nextPage) {
    navigateToFinancePage(nextPage)
  }


  const quickAddDefaultDate = isCalendarPage ? (calendarQuickAddDate || today()) : undefined

  const pageProps = {
    user,
    data: deletionOnly ? createAccountHydration(user.uid).data : data,
    profile: deletionOnly ? { deletionPending: true } : profile,
    deletionRecovery,
    symbol,
    privacyMode,
    exchangeRates,
    subTab: routeSubTab || (page === 'breakdown' ? 'insights' : page === 'recurring' ? '' : page),

    billPaymentTarget,
    debtPaymentTarget,
    activeTab: page,
    onTogglePrivacy: togglePrivacy,
    onSelectedDateChange: setCalendarQuickAddDate,
    onPayBill: (billId) => handleNotificationAction({ action: { type: 'payBill', page: 'bills', billId } }),
    onPayDebt: (debtId) => handleNotificationAction({ action: { type: 'payDebt', page: 'debts', debtId } }),
    actionRequest: buhayActionRequest?.space === 'buhay' ? buhayActionRequest : null,
    onActionHandled: handleBuhayActionHandled,
    onBuhayAction: openBuhayAction,
    onNavigate: handleDashboardNavigate,
  }

  const quickAddDialogLabel = quickAddSheet.mode === 'import'
    ? 'Import screenshot'
    : quickAddSheet.mode === 'grocery'
      ? 'Grocery mode'
      : quickAddSheet.type === 'income'
        ? 'Log income'
        : 'Track expense'

  if ((!accountReady && !deletionOnly) || auth.currentUser?.uid !== user.uid) {
    if (syncIssue && auth.currentUser?.uid === user.uid) {
      return <div role="alert" style={{ padding: 24, textAlign: 'center' }}><h1>Could not load your account data</h1><p>Financial records and exports stay hidden until your account is ready.</p><button type="button" onClick={() => window.location.reload()}>Try again</button><button type="button" disabled={logoutBusy} onClick={handleLogout}>Log out</button></div>
    }
    return <PageLoader message="Loading your account data..." />
  }

  return (
    <div className={`${styles.shell} ${neoEnabled ? 'neo' : ''} ${isCalendarPage ? styles.shellCalendar : ''} ${activeSpace === 'dashboard' ? styles.shellDashboard : ''} ${styles.shellBuhay}`}>
      {!deletionOnly && <>
      <input ref={quickAddFocusProxyRef} type="text" inputMode="decimal" style={{ opacity: 0, position: 'absolute', top: -9999, pointerEvents: 'none' }} aria-hidden="true" tabIndex={-1} />
      <a href="#app-main" className="skipLink">Skip to main content</a>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarTop}>
          <div className={styles.logoWrap}>
            <BrandLogo to="/" />
          </div>
        </div>
        {APP_SPACES.length > 1 && (
          <div className={styles.sidebarSpaceRail}>
            {APP_SPACES.map(space => (
              <button
                key={space.id}
                type="button"
                className={`${styles.spaceRailBtn} ${activeSpace === space.id ? styles.spaceRailBtnActive : ''}`}
                onClick={() => openSpace(space.id)}
                title={space.label}
                aria-label={`Switch to ${space.label}`}
                aria-pressed={activeSpace === space.id}
              >
                {NAV_ICONS[space.iconKey]}
              </button>
            ))}
          </div>
        )}
        <nav className={styles.sidebarNav} aria-label="Finance navigation">
          {sidebarGroups.map(group => {
            const isCollapsed = group.section ? !!collapsedSections[group.section] : false
            return (
              <div key={group.section || 'group'} className={styles.navGroup}>
                {group.section && (
                  <button
                    type="button"
                    className={styles.navSectionToggle}
                    onClick={() => setCollapsedSections(prev => ({ ...prev, [group.section]: !prev[group.section] }))}
                    aria-expanded={!isCollapsed}
                    aria-controls={`nav-group-${group.section}`}
                  >
                    <span>{group.section}</span>
                    <span className={styles.navSectionChevron} aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
                  </button>
                )}
                {!isCollapsed && (
                  <div id={group.section ? `nav-group-${group.section}` : undefined}>
                    {group.items.map(n => (
                      <button
                        key={n.id}
                        type="button"
                        id={`${activeSpace}-nav-${n.id}`}
                        className={`${styles.navItem} ${(
                          n.id === 'crypto'
                            ? page === 'accounts' && routeSubTab === 'crypto'
                            : n.id === 'accounts'
                              ? page === 'accounts' && routeSubTab !== 'crypto'
                              : page === n.id
                        ) ? styles.active : ''}`}
                        onClick={() => {
                          navigateToFinancePage(n.id)
                        }}
                        aria-current={(
                          n.id === 'crypto'
                            ? page === 'accounts' && routeSubTab === 'crypto'
                            : n.id === 'accounts'
                              ? page === 'accounts' && routeSubTab !== 'crypto'
                              : page === n.id
                        ) ? 'page' : undefined}
                        aria-label={`Open ${n.label}`}
                      >
                        <span className={styles.icon} aria-hidden="true">{NAV_ICONS[n.iconKey]}</span> {n.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </nav>
        <div className={styles.sidebarBottom}>
          <div className={styles.sidebarBottomLabel}>Signed in</div>
          <div className={styles.userCard}>
            <div className={styles.userInfo}>
              <div className={styles.avatar}>{getInitials(user.displayName || user.email)}</div>
              <div className={styles.userCopy}>
                <div className={styles.userName}>{user.displayName || 'User'}</div>
                <div className={styles.userEmail}>{user.email}</div>
              </div>
            </div>
          </div>
          <div className={styles.sidebarActions}>
            <button
              type="button"
              className={styles.btnSettings}
              onClick={openSettings}
              title="Settings"
            >
              <span className={styles.icon} aria-hidden="true">{NAV_ICONS.settings}</span>
              Settings
            </button>
            <button type="button" className={styles.btnLogout} disabled={logoutBusy} onClick={handleLogout}>Log out</button>
          </div>
        </div>
      </aside>
      <div className={`${styles.mainWrap} ${isCalendarPage ? styles.mainWrapCalendar : ''} ${chromeMode.compact ? styles.mainWrapScrolled : ''} ${chromeMode.hidden ? styles.mainWrapChromeHidden : ''}`}>
        <header className={styles.topBar} onClick={handleTopBarTap}>
          <div className={styles.topBarLeft}>
            <div className={styles.mobileLogoOnly}>
              <BrandLogo to="/app" />
            </div>
            <div className={styles.desktopTitleOnly}>
              <span className={styles.desktopTitleText}>{currentNavItem?.label || 'Buhay'}</span>
            </div>
          </div>
          <div className={styles.topBarRight}>
            <button
              type="button"
              className={styles.topBarQuickAdd}
              onClick={() => openQuickAdd('expense')}
              aria-label="Quick add transaction"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
              <span>Quick Add</span>
            </button>

            <button
              type="button"
              className={styles.themeBtn}
              onClick={togglePrivacy}
              title={privacyMode ? 'Show sensitive balances' : 'Hide sensitive balances'}
              aria-label={privacyMode ? 'Show sensitive balances' : 'Hide sensitive balances'}
            >
              {privacyMode ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
                  <line x1="1" y1="1" x2="23" y2="23"/>
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                  <circle cx="12" cy="12" r="3"/>
                </svg>
              )}
            </button>
            <button
              type="button"
              className={styles.themeBtn}
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="5"/>
                  <line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/>
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
                  <line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/>
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
                </svg>
              )}
            </button>
              <NotificationBell data={data} profile={profile} privacyMode={privacyMode} onAction={handleNotificationAction} space={activeSpace} />
          </div>
        </header>
        {syncIssue && (
          <div className={styles.syncBannerWrap}>
            <div className={styles.syncBanner} role="alert">
              <div className={styles.syncBannerIcon} aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 9v4"/>
                  <path d="M12 17h.01"/>
                  <path d="M10.3 4.3 2.8 17.2A2 2 0 0 0 4.5 20h15a2 2 0 0 0 1.7-2.8L13.7 4.3a2 2 0 0 0-3.4 0Z"/>
                </svg>
              </div>
              <div className={styles.syncBannerCopy}>
                <div className={styles.syncBannerTitle}>{syncIssue.title}</div>
                <div className={styles.syncBannerMeta}>{syncIssue.message}</div>
              </div>
              <button type="button" className={styles.syncBannerAction} onClick={() => window.location.reload()}>
                Refresh
              </button>
              <button type="button" className={styles.syncBannerDismiss} onClick={() => setSyncIssue(null)} aria-label="Dismiss sync warning">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18"/>
                  <line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
          </div>
        )}

        {!!user?.email && !emailVerified && (
          <div className={styles.verifyBannerWrap}>
            <div className={styles.verifyBanner}>
              <div>
                <div className={styles.verifyBannerEyebrow}>Verify your email</div>
                <div className={styles.verifyBannerTitle}>Finish setting up your account</div>
                <div className={styles.verifyBannerMeta}>
                  You can keep using Buhay, but verified accounts are easier to recover and change securely.
                </div>
                {verifyBannerMsg.text && (
                  <div className={`${styles.verifyBannerStatus} ${verifyBannerMsg.ok ? styles.verifyBannerStatusOk : styles.verifyBannerStatusWarn}`}>
                    {verifyBannerMsg.text}
                  </div>
                )}
              </div>
              <div className={styles.verifyBannerActions}>
                <button className={styles.verifyBannerPrimary} onClick={handleResendVerification} disabled={verifySending}>
                  {verifySending ? 'Sending...' : 'Resend email'}
                </button>
              </div>
            </div>
          </div>
        )}
        <main ref={mainRef} id="app-main" className={`${styles.main} ${isCalendarPage ? styles.mainCalendar : ''}`}>
          <PageErrorBoundary key={pageBoundaryKey} onRecover={() => navigateToFinancePage(DEFAULT_SPACE_PAGES.buhay)}>
            <Suspense fallback={<PageLoading />}>
              <PageComponent {...pageProps} />
            </Suspense>
          </PageErrorBoundary>
        </main>
      </div>
      <QuickAddModal
        quickAddSheet={quickAddSheet}
        closeQuickAdd={closeQuickAdd}
        quickAddDialogLabel={quickAddDialogLabel}
        user={user}
        profile={profile}
        data={data}
        symbol={symbol}
        quickAddDefaultDate={quickAddDefaultDate}
        handleQuickAddTypeChange={handleQuickAddTypeChange}
      />
      {workspaceDropdownOpen && (
        <>
          <div className={styles.workspaceDropdownBackdrop} onClick={() => setWorkspaceDropdownOpen(false)} aria-hidden="true" />
          <div className={styles.workspaceDropdown}>
            <div className={styles.workspaceDropdownHeader}>Switch Space</div>
            {APP_SPACES.map(space => (
              <button
                key={space.id}
                type="button"
                className={`${styles.workspaceDropdownItem} ${activeSpace === space.id ? styles.workspaceDropdownItemActive : ''}`}
                onClick={() => openSpace(space.id)}
              >
                <span className={styles.workspaceDropdownIcon}>{NAV_ICONS[space.iconKey]}</span>
                <span className={styles.workspaceDropdownCopy}>
                  <span className={styles.workspaceDropdownName}>{space.label}</span>
                  <span className={styles.workspaceDropdownMeta}>{space.meta}</span>
                </span>
                {activeSpace === space.id && <span className={styles.workspaceDropdownCheck}>✓</span>}
              </button>
            ))}
          </div>
        </>
      )}
      {mobileNavMenuOpen && (
        <>
          <button
            type="button"
            className={styles.mobileNavBackdrop}
            onClick={() => setMobileNavMenuOpen(false)}
            aria-label="Close more pages"
          />
          <div
            ref={mobileMoreSheetRef}
            className={styles.mobileNavSheet}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-more-title"
            aria-describedby="mobile-more-description"
          >
            <div className="srOnly" id="mobile-more-description">Extra app pages and tools.</div>
            <div className={styles.mobileNavSheetHandle} aria-hidden="true" />
            <div className={styles.mobileNavSheetHeader}>
              <div className={styles.mobileNavSheetTitle} id="mobile-more-title">{mobileMoreTitle}</div>
              <button
                type="button"
                className={styles.mobileNavSheetClose}
                onClick={() => setMobileNavMenuOpen(false)}
                aria-label="Close more pages"
              >
                ✕
              </button>
            </div>
            <div className={styles.mobileNavSheetBody}>
              {mobileMoreGroups.map(group => (
                <section key={group.title} className={styles.mobileNavGroup}>
                  <div className={styles.mobileNavGroupTitle}>{group.title}</div>
                  <div className={styles.mobileNavList}>
                    {group.items.map(n => (
                      <button
                        key={n.id}
                        type="button"
                        className={`${styles.mobileNavLink} ${page === n.id ? styles.mobileNavLinkActive : ''}`}
                        onClick={() => {
                          if (n.id === 'settings') {
                            openSettings()
                          } else {
                            navigateToFinancePage(n.id)
                          }
                          setMobileNavMenuOpen(false)
                        }}
                        aria-current={page === n.id ? 'page' : undefined}
                        aria-label={`Open ${n.label}`}
                      >
                        <span className={styles.mobileNavLinkIcon}>{NAV_ICONS[n.iconKey]}</span>
                        <span className={styles.mobileNavLinkCopy}>
                          <span className={styles.mobileNavLinkLabel}>{n.label}</span>
                        </span>
                        <span className={styles.mobileNavLinkChevron} aria-hidden="true">›</span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </>
      )}
      <nav className={`${styles.bottomNav} ${shouldHideBottomNav ? styles.bottomNavHidden : ''}`} aria-label="Primary navigation">
        {bottomNav.slice(0, 2).map(n => (
          <button
            key={`${n.space}-${n.id}`}
            type="button"
            id={`${n.space}-nav-${n.id}`}
            className={`${styles.bottomNavItem} ${isBottomNavItemActive(n) ? styles.active : ''}`}
            onClick={() => handleBottomNavSelect(n)}
            aria-current={isBottomNavItemActive(n) ? 'page' : undefined}
            aria-label={`Open ${n.label}`}
          >
            <span className={styles.bottomNavIcon}>{NAV_ICONS[n.iconKey]}</span>
            <span className={styles.bottomNavLabel}>{n.label}</span>
          </button>
        ))}
        <button
          type="button"
          className={styles.bottomNavQuickAdd}
          onClick={() => openQuickAdd('expense')}
          aria-label="Quick add transaction"
          title="Quick add"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
        </button>
        {bottomNav.slice(2, 3).map(n => (
          <button
            key={`${n.space}-${n.id}`}
            type="button"
            id={`${n.space}-nav-${n.id}`}
            className={`${styles.bottomNavItem} ${isBottomNavItemActive(n) ? styles.active : ''}`}
            onClick={() => handleBottomNavSelect(n)}
            aria-current={isBottomNavItemActive(n) ? 'page' : undefined}
            aria-label={`Open ${n.label}`}
          >
            <span className={styles.bottomNavIcon}>{NAV_ICONS[n.iconKey]}</span>
            <span className={styles.bottomNavLabel}>{n.label}</span>
          </button>
        ))}
        {!!mobileMoreNav.length && (
          <button
          type="button"
          className={`${styles.bottomNavItem} ${(isMorePage || mobileNavMenuOpen) ? styles.active : ''}`}
          onClick={toggleMobileNavMenu}
          aria-expanded={mobileNavMenuOpen}
          aria-label="More pages"
          aria-haspopup="dialog"
        >
          <span className={styles.bottomNavIcon}>{NAV_ICONS.more}</span>
          <span className={styles.bottomNavLabel}>More</span>
        </button>
        )}
      </nav>

      <ChangelogModal changelogData={changelogData} dismissChangelog={dismissChangelog} />
      </>}
      <SettingsModal 
        isSettingsOpen={isSettingsOpen || deletionOnly}
        deletionRecovery={deletionRecovery}
        setIsSettingsOpen={setIsSettingsOpen} 
        activeSpaceConfig={activeSpaceConfig} 
        pageProps={pageProps} 
        NAV_ICONS={NAV_ICONS} 
      />
      {!deletionOnly && activeTour && (
        <GuidedTour
          space={activeTour}
          activeTab={getActiveTourTab()}
          onTabChange={handleTourTabChange}
          onFinish={handleFinishTour}
        />
      )}
    </div>
  )
}
