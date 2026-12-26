import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import {
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reload,
  updatePassword,
  updateProfile,
  verifyBeforeUpdateEmail,
} from 'firebase/auth'
import { deleteField } from 'firebase/firestore'
import { auth, getEmailActionSettings, getVerificationEmailErrorMessage, sendVerificationEmailSafe } from '../lib/firebase'
import { fsAdd, fsDeleteAccountData, fsResetFinancialData, fsReadBackupSnapshot, fsRestoreBackup, fsSetProfile } from '../lib/firestore'
import { LEGAL_CONTACT_EMAIL, LEGAL_CONTACT_HREF, LEGAL_OPERATOR_NAME } from '../lib/legal'
import { DEFAULT_NOTIFICATION_PREFS, getNotificationPrefs } from '../lib/notifications'
import { generateStructuredCSV, generateCleanJSONBackup, parseAndValidateBackup } from '../lib/exportEngine'
import FinancialStatementModal from '../components/FinancialStatementModal'
import SettingsAccountSection from '../components/settings/SettingsAccountSection'
import SettingsPreferencesSection from '../components/settings/SettingsPreferencesSection'
import SettingsPrivacySection from '../components/settings/SettingsPrivacySection'
import SettingsDataSection from '../components/settings/SettingsDataSection'
import SettingsDangerSection from '../components/settings/SettingsDangerSection'
import SettingsAboutFooter from '../components/settings/SettingsAboutFooter'
import { confirmApp, notifyApp } from '../lib/appFeedback'
import { CURRENCIES, displayValue, fmt, formatDisplayDate, maskMoney, playTick, today } from '../lib/utils'
import styles from './Page.module.css'
import settStyles from './Settings.module.css'

const VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0'

const FEEDBACK_PRESETS = {
  feedback: {
    title: 'Send Feedback',
    prompt: 'Share suggestions or ideas that would make Buhay more helpful for you.',
  },
  bug: {
    title: 'Report a Bug',
    prompt: 'Tell us what broke, what you expected, and which screen you were using.',
  },
  rating: {
    title: 'Rate Your Experience',
    prompt: 'How is Buhay working for you so far?',
  },
  testimonial: {
    title: 'Share a Testimonial',
    prompt: 'Write a short quote we can feature on the Buhay landing page if you consent.',
  },
}

const NOTIFICATION_OPTIONS = [
  {
    key: 'budget',
    title: 'Budget alerts',
    desc: 'Warnings when a category budget is close to or over its limit.',
  },
  {
    key: 'bills',
    title: 'Bill reminders',
    desc: 'Due-soon and overdue bill reminders based on your saved bills.',
  },
  {
    key: 'goals',
    title: 'Goal milestones',
    desc: 'Alerts when savings goals are almost complete or fully reached.',
  },
  {
    key: 'spending',
    title: 'High-spend warnings',
    desc: 'Warnings when one day of spending takes a large share of your total budget.',
  },
]

const BACKUP_COLLECTIONS = [
  { key: 'income', label: 'Income' },
  { key: 'expenses', label: 'Expenses' },
  { key: 'bills', label: 'Bills' },
  { key: 'goals', label: 'Savings goals' },
  { key: 'debts', label: 'Debts & credit lines' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'budgets', label: 'Budgets' },
  { key: 'receipts', label: 'Receipts' },
  { key: 'transfers', label: 'Transfers' },
  { key: 'calendarEvents', label: 'Calendar reminders' },
  { key: 'balanceOverrideLog', label: 'Balance logs' },
  { key: 'portfolioHoldings', label: 'Portfolio holdings' },
]

const DONATION_WALLETS = [
  {
    key: 'bitcoin',
    title: 'Bitcoin',
    shortTitle: 'BTC',
    address: 'bc1qe02rw0xqdx7sesypat9ghp923j6hm5hxv6penp',
  },
  {
    key: 'solana',
    title: 'Solana',
    shortTitle: 'SOL',
    address: 'DbVfaDpfTfij2KKfMESbxEk8wwQucuxP36HT4PjvJrXY',
  },
]


function buildBackupSummary(backup) {
  const summary = BACKUP_COLLECTIONS.map(item => {
    const included = Object.prototype.hasOwnProperty.call(backup, item.key)
    return {
      key: item.key,
      label: included ? item.label : `${item.label} (not included)`,
      count: included ? backup[item.key].length : '—',
    }
  })
  const hasProfile = Object.prototype.hasOwnProperty.call(backup, 'profile')
  summary.push({
    key: 'profile',
    label: hasProfile ? 'Profile settings' : 'Profile settings (not included)',
    count: hasProfile ? Object.keys(backup.profile).length : '—',
  })
  return summary
}

async function copyToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  if (typeof document === 'undefined') {
    throw new Error('Clipboard unavailable')
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'absolute'
  textarea.style.left = '-9999px'
  document.body.appendChild(textarea)
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)
}

function StatusBanner({ message }) {
  if (!message?.text) return null

  const ok = Boolean(message.ok)
  return (
    <div
      className={`${settStyles.statusBanner} ${ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`}
      role={ok ? 'status' : 'alert'}
      aria-live={ok ? 'polite' : 'assertive'}
    >
      {ok ? '✓ ' : ''}{message.text}
    </div>
  )
}

function ToggleButton({ enabled, onClick, onLabel = 'On', offLabel = 'Off', disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`${settStyles.toggleButton} ${enabled ? settStyles.toggleButtonActive : ''}`}
    >
      {enabled ? onLabel : offLabel}
    </button>
  )
}

function ModeButton({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${settStyles.modeButton} ${active ? settStyles.modeButtonActive : ''}`}
    >
      {children}
    </button>
  )
}

function CardHeader({ title, description, eyebrow, badge }) {
  return (
    <div className={settStyles.sectionHeader}>
      <div className={settStyles.sectionHeaderCopy}>
        {eyebrow && <div className={settStyles.sectionEyebrow}>{eyebrow}</div>}
        <div className={settStyles.sectionTitleRow}>
          <div className={settStyles.sectionTitle}>{title}</div>
          {badge ? <span className={settStyles.sectionBadge}>{badge}</span> : null}
        </div>
        {description ? <p className={settStyles.sectionCopy}>{description}</p> : null}
      </div>
    </div>
  )
}

function DisclosureCard({ title, description, eyebrow, badge, className = '', defaultOpen = false, children }) {
  return (
    <details className={`${className} ${settStyles.disclosureCard}`} open={defaultOpen}>
      <summary className={settStyles.disclosureSummary}>
        <div className={settStyles.disclosureCopy}>
          {eyebrow ? <div className={settStyles.sectionEyebrow}>{eyebrow}</div> : null}
          <div className={settStyles.sectionTitleRow}>
            <div className={settStyles.sectionTitle}>{title}</div>
            {badge ? <span className={settStyles.sectionBadge}>{badge}</span> : null}
          </div>
          {description ? <p className={`${settStyles.sectionCopy} ${settStyles.disclosureMeta}`}>{description}</p> : null}
        </div>
        <span className={settStyles.disclosureChevron} aria-hidden="true">⌄</span>
      </summary>
      <div className={settStyles.disclosureBody}>
        {children}
      </div>
    </details>
  )
}

export default function Settings({ user, data, profile, symbol, privacyMode = false }) {
  const s = symbol || '₱'
  const restoreInputRef = useRef(null)
  const [profileForm, setProfileForm] = useState({ currency: 'PHP' })
  const [notificationPrefs, setNotificationPrefs] = useState(DEFAULT_NOTIFICATION_PREFS)
  const [profileSaved, setProfileSaved] = useState(false)
  const [notifMsg, setNotifMsg] = useState({ text: '', ok: false })
  const [resetting, setResetting] = useState(false)
  const [resetDone, setResetDone] = useState(false)
  const [exportDone, setExportDone] = useState(false)
  const [jsonExportDone, setJsonExportDone] = useState(false)
  const [showStatementModal, setShowStatementModal] = useState(false)


  const [accountForm, setAccountForm] = useState({ displayName: '', newEmail: '', password: '' })
  const [accountMsg, setAccountMsg] = useState({ text: '', ok: false })
  const [accountSaving, setAccountSaving] = useState(false)
  const [verifySending, setVerifySending] = useState(false)
  const [emailVerified, setEmailVerified] = useState(() => Boolean(auth.currentUser?.emailVerified || user?.emailVerified))
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' })
  const [pwMsg, setPwMsg] = useState({ text: '', ok: false })
  const [pwLoading, setPwLoading] = useState(false)
  const [restoreMode, setRestoreMode] = useState('merge')
  const [restorePreview, setRestorePreview] = useState(null)
  const [restoreMsg, setRestoreMsg] = useState({ text: '', ok: false })
  const [restoreLoading, setRestoreLoading] = useState(false)
  const [backupBusy, setBackupBusy] = useState(false)
  const backupBusyRef = useRef(false)
  const [feedbackModal, setFeedbackModal] = useState(null)
  const [feedbackSending, setFeedbackSending] = useState(false)
  const [feedbackSaved, setFeedbackSaved] = useState('')
  const [feedbackForm, setFeedbackForm] = useState({ kind: 'feedback', rating: 0, message: '', allowFeature: false })
  const [deleteAccountForm, setDeleteAccountForm] = useState({ password: '', confirmText: '' })
  const [deleteAccountMsg, setDeleteAccountMsg] = useState({ text: '', ok: false })
  const [deleteAccountLoading, setDeleteAccountLoading] = useState(false)
  const [activeCategory, setActiveCategory] = useState('all')
  const [donationMsg, setDonationMsg] = useState({ text: '', ok: false })
  const [legalMsg, setLegalMsg] = useState({ text: '', ok: false })
  const feedbackOverlayRef = useRef(null)

  useEffect(() => {
    if (feedbackModal) {
      const prevBodyOverflow = document.body.style.overflow
      const prevHtmlOverflow = document.documentElement.style.overflow
      document.body.style.overflow = 'hidden'
      document.documentElement.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = prevBodyOverflow
        document.documentElement.style.overflow = prevHtmlOverflow
      }
    }
  }, [feedbackModal])

  useEffect(() => {
    if (profile && Object.keys(profile).length > 0) {
      setProfileForm({
        currency: profile.currency || 'PHP',
      })
    }
    setNotificationPrefs(getNotificationPrefs(profile))
  }, [profile])

  useEffect(() => {
    setAccountForm(current => ({
      ...current,
      displayName: user?.displayName || auth.currentUser?.displayName || '',
      newEmail: '',
      password: '',
    }))
    setEmailVerified(Boolean(auth.currentUser?.emailVerified || user?.emailVerified))
  }, [user])

  function setPF(key, value) {
    setProfileForm(current => ({ ...current, [key]: value }))
  }

  function setAccountField(key, value) {
    setAccountForm(current => ({ ...current, [key]: value }))
  }

  async function handleSaveProfile() {
    await fsSetProfile(user.uid, {
      currency: profileForm.currency,
      salary: deleteField(),
      paySchedule: deleteField(),
      lastPayday: deleteField(),
      billingPlan: deleteField(),
      billingStatus: deleteField(),
      billingProvider: deleteField(),
      billingMode: deleteField(),
      billingReferenceNumber: deleteField(),
      billingActivatedAt: deleteField(),
      billingLinkId: deleteField(),
      billingCanceledAt: deleteField(),
      importUsage: deleteField(),
    })
    setProfileSaved(true)
    window.setTimeout(() => setProfileSaved(false), 3000)
  }

  async function handleNotificationToggle(key) {
    const previous = notificationPrefs
    const next = { ...notificationPrefs, [key]: !notificationPrefs[key] }
    setNotificationPrefs(next)
    try {
      await fsSetProfile(user.uid, { notificationPrefs: next })
      setNotifMsg({ text: 'Notification preferences saved.', ok: true })
    } catch {
      setNotificationPrefs(previous)
      setNotifMsg({ text: 'Could not save notification preferences.', ok: false })
    }
  }



  async function handleSaveAccountProfile() {
    const currentUser = auth.currentUser
    if (!currentUser) return

    const displayName = accountForm.displayName.trim()
    if (!displayName) {
      setAccountMsg({ text: 'Display name is required.', ok: false })
      return
    }

    setAccountSaving(true)
    setAccountMsg({ text: '', ok: false })
    try {
      await updateProfile(currentUser, { displayName })
      await fsSetProfile(user.uid, { displayName })
      await reload(currentUser)
      setAccountMsg({ text: 'Account profile updated.', ok: true })
    } catch {
      setAccountMsg({ text: 'Could not update your account profile.', ok: false })
    } finally {
      setAccountSaving(false)
    }
  }

  async function handleSendVerification() {
    const currentUser = auth.currentUser
    if (!currentUser?.email) return
    if (emailVerified) {
      setAccountMsg({ text: 'Your email is already verified.', ok: true })
      return
    }

    setVerifySending(true)
    setAccountMsg({ text: '', ok: false })
    try {
      await sendVerificationEmailSafe(currentUser)
      setAccountMsg({ text: 'Verification email sent.', ok: true })
    } catch (error) {
      setAccountMsg({ text: getVerificationEmailErrorMessage(error), ok: false })
    } finally {
      setVerifySending(false)
    }
  }

  async function handleChangeEmail() {
    const currentUser = auth.currentUser
    if (!currentUser?.email) return

    const nextEmail = accountForm.newEmail.trim()
    if (!nextEmail) return setAccountMsg({ text: 'Enter the new email address first.', ok: false })
    if (nextEmail === currentUser.email) return setAccountMsg({ text: 'That email is already on your account.', ok: false })
    if (!accountForm.password) return setAccountMsg({ text: 'Enter your current password to update your email.', ok: false })

    setAccountSaving(true)
    setAccountMsg({ text: '', ok: false })
    try {
      const credential = EmailAuthProvider.credential(currentUser.email, accountForm.password)
      await reauthenticateWithCredential(currentUser, credential)
      await verifyBeforeUpdateEmail(currentUser, nextEmail, getEmailActionSettings())
      setAccountForm(current => ({ ...current, newEmail: '', password: '' }))
      setAccountMsg({ text: `Verification sent to ${nextEmail}. Confirm it to finish changing your email.`, ok: true })
    } catch (error) {
      const message =
        error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential'
          ? 'Current password is incorrect.'
          : error.code === 'auth/email-already-in-use'
            ? 'That email is already in use.'
            : error.code === 'auth/invalid-email'
              ? 'Enter a valid email address.'
              : 'Could not start the email update. Try again.'
      setAccountMsg({ text: message, ok: false })
    } finally {
      setAccountSaving(false)
    }
  }

  async function handleChangePassword() {
    setPwMsg({ text: '', ok: false })
    if (!pwForm.current || !pwForm.next || !pwForm.confirm) return setPwMsg({ text: 'Enter all three password fields.', ok: false })
    if (pwForm.next.length < 6) return setPwMsg({ text: 'New password must be at least 6 characters.', ok: false })
    if (pwForm.next !== pwForm.confirm) return setPwMsg({ text: 'New passwords do not match.', ok: false })
    setPwLoading(true)
    try {
      const credential = EmailAuthProvider.credential(user.email, pwForm.current)
      await reauthenticateWithCredential(auth.currentUser, credential)
      await updatePassword(auth.currentUser, pwForm.next)
      setPwMsg({ text: 'Password changed successfully.', ok: true })
      setPwForm({ current: '', next: '', confirm: '' })
    } catch (error) {
      const message = error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential'
        ? 'Current password is incorrect.'
        : 'Failed to change password. Try again.'
      setPwMsg({ text: message, ok: false })
    } finally {
      setPwLoading(false)
    }
  }


  function exportCSV() {
    if (backupBusyRef.current) return
    try {
      const csv = generateStructuredCSV(data, profile, s)
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `buhay-financial-ledger-${today()}.csv`
      anchor.click()
      URL.revokeObjectURL(url)
      setExportDone(true)
      window.setTimeout(() => setExportDone(false), 3000)
    } catch {
      notifyApp({ title: 'Export failed', message: 'Could not generate CSV ledger.', tone: 'error' })
    }
  }

  function beginBackupOperation() {
    if (backupBusyRef.current || resetting || deleteAccountLoading) return false
    backupBusyRef.current = true
    setBackupBusy(true)
    return true
  }

  function endBackupOperation() {
    backupBusyRef.current = false
    setBackupBusy(false)
  }

  async function exportJSON() {
    if (!beginBackupOperation()) return
    try {
      const snapshot = await fsReadBackupSnapshot(user.uid)
      const payload = generateCleanJSONBackup(snapshot.data, snapshot.profile)
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `buhay-backup-${today()}.json`
      anchor.click()
      URL.revokeObjectURL(url)
      setJsonExportDone(true)
      window.setTimeout(() => setJsonExportDone(false), 3000)
    } catch {
      notifyApp({ title: 'Backup failed', message: 'Could not read a complete backup from the server. Check your connection and try again.', tone: 'error' })
    } finally {
      endBackupOperation()
    }
  }

  async function handleRestoreFile(event) {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    if (!beginBackupOperation()) {
      input.value = ''
      return
    }

    setRestorePreview(null)
    setRestoreMode('merge')
    setRestoreMsg({ text: '', ok: false })
    try {
      const text = await file.text()
      const parsed = parseAndValidateBackup(text)
      setRestorePreview({
        fileName: file.name,
        exportedAt: parsed.exportedAt,
        summary: buildBackupSummary(parsed.normalized),
        backup: parsed.normalized,
      })
      setRestoreMsg({ text: 'Backup file loaded and verified. Review before restoring.', ok: true })
    } catch (error) {
      setRestoreMsg({ text: error.message || 'Could not read that backup file.', ok: false })
    } finally {
      input.value = ''
      endBackupOperation()
    }
  }

  function selectRestoreMode(mode) {
    if (!backupBusyRef.current) setRestoreMode(mode)
  }

  async function handleRestoreBackup() {
    if (!restorePreview?.backup || !beginBackupOperation()) return
    const backup = restorePreview.backup
    const mode = restoreMode
    setRestoreLoading(true)
    try {
      const confirmed = await confirmApp({
        title: mode === 'replace' ? 'Replace current data?' : 'Merge backup?',
        message: mode === 'replace'
          ? 'Only included collections and profile settings will be replaced. A collection with 0 records will be cleared; omitted data stays unchanged. For point-in-time recovery, choose a known complete backup. Avoid editing Buhay on other devices until the restore finishes. Receipt image files are not included.'
          : 'Matching records, including account balances, may be overwritten while unmatched records are retained. This can mix different snapshots. Choose Replace with a known complete backup for point-in-time recovery. Avoid editing Buhay on other devices during restoration. Receipt image files are not included.',
        confirmLabel: mode === 'replace' ? 'Replace data' : 'Merge backup',
        cancelLabel: 'Cancel',
        tone: mode === 'replace' ? 'danger' : 'default',
      })
      if (!confirmed) return

      setRestoreMsg({ text: '', ok: false })
      await fsRestoreBackup(user.uid, backup, mode)
      setRestoreMsg({
        text: mode === 'replace'
          ? 'Backup restored. Included data was replaced; omitted data was preserved.'
          : 'Backup restored. Current app data was merged.',
        ok: true,
      })
      setRestorePreview(null)
    } catch (error) {
      const incomplete = error?.code === 'backup/rollback-incomplete'
      if (incomplete) setRestorePreview(null)
      setRestoreMsg({
        text: incomplete
          ? 'Restore failed and rollback was incomplete. Export and review your current data before uploading a backup again.'
          : 'Restore failed. Check your connection and try again.',
        ok: false,
      })
    } finally {
      setRestoreLoading(false)
      endBackupOperation()
    }
  }

  async function handleReset() {
    if (backupBusyRef.current) return
    const confirmed = await confirmApp({
      title: 'Reset financial records?',
      message: 'This permanently deletes your transactions, receipts, accounts, credit cards, debts, bills, budgets, and savings records while keeping your account login active. This cannot be undone.',
      confirmLabel: 'Reset data',
      cancelLabel: 'Cancel',
      tone: 'danger',
    })
    if (!confirmed || backupBusyRef.current) return
    setResetting(true)
    try {
      await fsResetFinancialData(user.uid)
      setResetDone(true)
      window.setTimeout(() => setResetDone(false), 4000)
    } catch {
      notifyApp({ title: 'Reset failed', message: 'Please try again.', tone: 'error' })
    } finally {
      setResetting(false)
    }
  }

  async function handleDeleteAccount() {
    const currentUser = auth.currentUser
    if (!currentUser?.email) return

    if (deleteAccountForm.confirmText.trim().toUpperCase() !== 'DELETE') {
      setDeleteAccountMsg({ text: 'Type DELETE to confirm full account deletion.', ok: false })
      return
    }

    if (!deleteAccountForm.password) {
      setDeleteAccountMsg({ text: 'Enter your current password first.', ok: false })
      return
    }

    const confirmed = await confirmApp({
      title: 'Delete Buhay account?',
      message: 'This permanently removes your account, all financial data, saved receipts, profile, feedback, and login. This cannot be undone.',
      confirmLabel: 'Delete account',
      cancelLabel: 'Cancel',
      tone: 'danger',
    })
    if (!confirmed) return

    setDeleteAccountLoading(true)
    setDeleteAccountMsg({ text: '', ok: false })

    try {
      const credential = EmailAuthProvider.credential(currentUser.email, deleteAccountForm.password)
      await reauthenticateWithCredential(currentUser, credential)
      await fsDeleteAccountData(user.uid)
      await deleteUser(currentUser)
    } catch (error) {
      const message =
        error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential'
          ? 'Current password is incorrect.'
          : error.code === 'auth/requires-recent-login'
            ? 'Please log in again, then retry deleting your account.'
            : 'Could not delete your account. Please try again.'
      setDeleteAccountMsg({ text: message, ok: false })
    } finally {
      setDeleteAccountLoading(false)
    }
  }

  function openFeedback(kind) {
    setFeedbackSaved('')
    setFeedbackModal(kind)
    setFeedbackForm({
      kind,
      rating: 0,
      message: '',
      allowFeature: kind === 'testimonial',
    })
  }

  async function submitFeedback() {
    if (!feedbackModal) return
    if (!feedbackForm.message.trim() && feedbackModal !== 'rating') {
      notifyApp({ title: 'Message needed', message: 'Please add a message first.', tone: 'warning' })
      return
    }
    if (feedbackModal === 'rating' && !feedbackForm.rating) {
      notifyApp({ title: 'Rating needed', message: 'Please select a rating.', tone: 'warning' })
      return
    }

    setFeedbackSending(true)
    try {
      await fsAdd(user.uid, 'feedback', {
        kind: feedbackForm.kind,
        rating: feedbackForm.rating || null,
        message: feedbackForm.message.trim(),
        allowFeature: feedbackForm.allowFeature,
        email: user.email,
        createdBy: user.displayName || user.email,
      })
      setFeedbackModal(null)
      setFeedbackSaved('Thanks. Your feedback was saved.')
    } catch {
      notifyApp({ title: 'Feedback not saved', message: 'Please check your connection and try again.', tone: 'error' })
    } finally {
      setFeedbackSending(false)
    }
  }

  async function handleCopyWallet(title, address) {
    try {
      await copyToClipboard(address)
      setDonationMsg({ text: `${title} wallet copied.`, ok: true })
    } catch {
      setDonationMsg({ text: `Could not copy the ${title} wallet right now.`, ok: false })
    }
    window.setTimeout(() => setDonationMsg({ text: '', ok: false }), 2800)
  }

  async function handleCopyLegalEmail() {
    try {
      await copyToClipboard(LEGAL_CONTACT_EMAIL)
      setLegalMsg({ text: 'Support email copied.', ok: true })
    } catch {
      setLegalMsg({ text: 'Could not copy the support email right now.', ok: false })
    }
    window.setTimeout(() => setLegalMsg({ text: '', ok: false }), 2800)
  }

  const totalTx = data.income.length + data.expenses.length
  const savingsTotal = data.goals.reduce((sum, goal) => sum + (goal.current || 0), 0)
  const money = value => displayValue(privacyMode, fmt(value, s), maskMoney(s))
  const showPublishConsent = feedbackForm.kind === 'testimonial' || Number(feedbackForm.rating) >= 4
  const currentEmail = auth.currentUser?.email || user?.email || ''
  const currentDisplayName = auth.currentUser?.displayName || user?.displayName || ''
  const restoreExportedAt = restorePreview?.exportedAt && !Number.isNaN(new Date(restorePreview.exportedAt).getTime())
    ? new Date(restorePreview.exportedAt).toLocaleString()
    : restorePreview?.exportedAt
  const enabledNotificationCount = NOTIFICATION_OPTIONS.filter(option => notificationPrefs[option.key]).length
  const trackedRecords = totalTx
    + data.bills.length
    + data.goals.length
    + data.accounts.length
    + data.budgets.length
    + (data.transfers || []).length
  const settingsCardClass = `${styles.card} ${settStyles.surfaceCard}`
  const settingsWideCardClass = `${styles.card} ${settStyles.surfaceCard} ${settStyles.fullSpanCard}`
  const settingsDangerCardClass = `${styles.card} ${settStyles.surfaceCard} ${settStyles.dangerCard}`
  const ctx = {
    user, data, profile, symbol: s, privacyMode,
    accountForm, setAccountField, accountMsg, accountSaving,
    handleSaveAccountProfile, handleSendVerification, emailVerified, verifySending,
    handleChangeEmail, pwForm, setPwForm, pwMsg, pwLoading, handleChangePassword,
    currentEmail, currentDisplayName,
    notificationPrefs, handleNotificationToggle, notifMsg,
    profileForm, setPF, profileSaved, handleSaveProfile,
    NOTIFICATION_OPTIONS, CURRENCIES,
    legalMsg, handleCopyLegalEmail, LEGAL_OPERATOR_NAME, LEGAL_CONTACT_EMAIL, LEGAL_CONTACT_HREF,
    showStatementModal, setShowStatementModal,
    exportDone, exportCSV, jsonExportDone, exportJSON,
    restoreInputRef, handleRestoreFile, restoreMsg, restorePreview,
    restoreMode, setRestoreMode: selectRestoreMode, restoreExportedAt, restoreLoading, handleRestoreBackup, backupBusy,
    money, totalTx, savingsTotal, s,
    resetDone, resetting, handleReset,
    deleteAccountForm, setDeleteAccountForm, deleteAccountMsg, deleteAccountLoading, handleDeleteAccount,
    feedbackSaved, openFeedback, VERSION,
    DONATION_WALLETS, donationMsg, handleCopyWallet,
    activeCategory, setActiveCategory,
    trackedRecords, enabledNotificationCount,
  }

  return (
    <div className={`${styles.page} ${settStyles.settingsPage}`}>
      <div className={settStyles.heroSection}>
        <div className={settStyles.heroCopy}>
          <div className={settStyles.pageEyebrow}>Settings</div>
          <div className={settStyles.pageTitle}>Everything important, kept simple.</div>
          <div className={settStyles.pageSub}>
            Use this page for account details, privacy, backup, and recovery. Extra tools stay lower down so the basics are easier to scan.
          </div>
        </div>

        <div className={settStyles.heroAside}>
          <div className={settStyles.heroAsideLabel}>Account status</div>
          <div className={settStyles.heroAsideValue}>{emailVerified ? 'Ready to recover' : 'Verify your email'}</div>
          <div className={settStyles.heroAsideTags}>
            <span className={`${settStyles.statusPill} ${emailVerified ? settStyles.statusPillOk : settStyles.statusPillWarn}`}>
              {emailVerified ? 'Verified email' : 'Verify email'}
            </span>
            <span className={settStyles.statusPill}>{profileForm.currency || 'PHP'}</span>
            <span className={settStyles.statusPill}>{trackedRecords} saved records</span>
            <span className={settStyles.statusPill}>{enabledNotificationCount}/{NOTIFICATION_OPTIONS.length} alerts on</span>
          </div>
          <div className={settStyles.heroAsideMeta}>
            {currentDisplayName || 'Buhay account'}
            {' · '}
            {currentEmail || 'Signed in'}
          </div>
        </div>
      </div>

      <div className={settStyles.categoryNavWrap}>
        <div className={settStyles.categoryNav} role="group" aria-label="Filter settings categories">
          {[
            { key: 'all', label: '✦ All' },
            { key: 'account', label: '👤 Account & Security' },
            { key: 'preferences', label: '⚙️ Preferences' },
            { key: 'data', label: '💾 Data & Backups' },
            { key: 'support', label: '💬 Support & About' },
            { key: 'danger', label: '⚠️ Danger Zone' },
          ].map(tab => (
            <button
              key={tab.key}
              type="button"
              className={`${settStyles.navTab} ${activeCategory === tab.key ? settStyles.navTabActive : ''}`}
              aria-pressed={activeCategory === tab.key}
              onClick={() => { playTick(); setActiveCategory(tab.key) }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className={settStyles.settingsGrid}>
        {(activeCategory === 'all' || activeCategory === 'account') && (
          <SettingsAccountSection ctx={ctx} />
        )}

        {(activeCategory === 'all' || activeCategory === 'preferences') && (
          <>
            <SettingsPreferencesSection ctx={ctx} />
            <SettingsPrivacySection ctx={ctx} />
          </>
        )}

        {(activeCategory === 'all' || activeCategory === 'data') && (
          <SettingsDataSection ctx={ctx} />
        )}

        {(activeCategory === 'all' || activeCategory === 'danger') && (
          <SettingsDangerSection ctx={ctx} />
        )}

        {(activeCategory === 'all' || activeCategory === 'support') && (
          <SettingsAboutFooter ctx={ctx} />
        )}
      </div>

      {feedbackModal && typeof document !== 'undefined' && createPortal(
        <div ref={feedbackOverlayRef} className={settStyles.feedbackOverlay} onClick={event => { if (event.target === event.currentTarget) setFeedbackModal(null) }}>
          <div className={settStyles.feedbackModal}>
            <div className={settStyles.feedbackHeader}>
              <div>
                <div className={settStyles.feedbackTitle}>{FEEDBACK_PRESETS[feedbackModal].title}</div>
                <div className={settStyles.feedbackPrompt}>{FEEDBACK_PRESETS[feedbackModal].prompt}</div>
              </div>
              <button className={settStyles.feedbackClose} onClick={() => setFeedbackModal(null)}>✕</button>
            </div>

            {feedbackModal === 'rating' && (
              <div className={settStyles.ratingRow}>
                {[1, 2, 3, 4, 5].map(value => (
                  <button
                    key={value}
                    className={`${settStyles.starBtn} ${feedbackForm.rating >= value ? settStyles.starBtnActive : ''}`}
                    onClick={() => setFeedbackForm(current => ({ ...current, rating: value }))}
                  >
                    ★
                  </button>
                ))}
              </div>
            )}

            <div className={styles.formGroup} style={{ marginBottom: 12 }}>
              <label>{feedbackModal === 'bug' ? 'What happened?' : feedbackModal === 'testimonial' ? 'Your testimonial' : 'Message'}</label>
              <textarea
                className={settStyles.feedbackTextarea}
                rows="5"
                placeholder={feedbackModal === 'bug' ? 'Describe the bug, steps, and expected result.' : 'Write your message here.'}
                value={feedbackForm.message}
                onChange={event => setFeedbackForm(current => ({ ...current, message: event.target.value }))}
              />
            </div>

            {showPublishConsent && (
              <label className={settStyles.consentRow}>
                <input
                  type="checkbox"
                  checked={feedbackForm.allowFeature}
                  onChange={event => setFeedbackForm(current => ({ ...current, allowFeature: event.target.checked }))}
                />
                <span>Can we feature this on the Buhay landing page?</span>
              </label>
            )}

            <div className={settStyles.feedbackActions}>
              <button className={settStyles.feedbackCancel} onClick={() => setFeedbackModal(null)}>Cancel</button>
              <button className={styles.btnAdd} style={{ flex: 1 }} onClick={submitFeedback} disabled={feedbackSending}>
                {feedbackSending ? 'Sending...' : 'Submit'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showStatementModal && (
        <FinancialStatementModal
          data={data}
          profile={profile}
          symbol={s}
          onClose={() => setShowStatementModal(false)}
        />
      )}
    </div>
  )
}
