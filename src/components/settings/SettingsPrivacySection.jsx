import { useEffect, useRef, useState } from 'react'
import { getOfflineDeviceStatus, processOfflineQueue, revokeOfflineDeviceTrust, resumeOfflineSync } from '../../lib/offlineQueue'
import { createAccountFeedback } from '../../lib/appFeedback'
import { Link } from 'react-router-dom'
import styles from '../../pages/Page.module.css'
import settStyles from '../../pages/Settings.module.css'

export default function SettingsPrivacySection({ ctx }) {
  const { legalMsg, handleCopyLegalEmail, LEGAL_OPERATOR_NAME, LEGAL_CONTACT_EMAIL, LEGAL_CONTACT_HREF, user, data } = ctx
  const { notifyApp } = createAccountFeedback(user?.uid)
  const [offlineStatus, setOfflineStatus] = useState(() => getOfflineDeviceStatus(user?.uid))
  const [online, setOnline] = useState(() => navigator.onLine !== false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  useEffect(() => {
    const refresh = () => {
      setOfflineStatus(getOfflineDeviceStatus(user?.uid))
      setOnline(navigator.onLine !== false)
    }
    refresh()
    const events = ['online', 'offline', 'storage', 'buhay:offline-queue-changed']
    events.forEach(event => window.addEventListener(event, refresh))
    return () => events.forEach(event => window.removeEventListener(event, refresh))
  }, [user?.uid])
  async function runPrivacyAction(action) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try { await action() }
    catch (error) {
      notifyApp({ title: 'Offline privacy action incomplete', message: error?.message || 'Please try again.', tone: 'error' })
    } finally {
      busyRef.current = false
      setBusy(false)
      setOfflineStatus(getOfflineDeviceStatus(user?.uid))
    }
  }

  return (
    <div className={`${styles.card} ${settStyles.surfaceCard}`}>
      <div className={settStyles.sectionHeader}>
        <div className={settStyles.sectionHeaderCopy}>
          <div className={settStyles.sectionEyebrow}>Trust</div>
          <div className={settStyles.sectionTitleRow}>
            <div className={settStyles.sectionTitle}>Privacy &amp; security</div>
          </div>
          <p className={settStyles.sectionCopy}>Manage offline device privacy, review your rights, and get privacy help.</p>
        </div>
      </div>

      <div className={settStyles.subsection} id="offline-device-privacy">
        <div className={settStyles.subsectionTitle}>Offline device privacy</div>
        <p className={settStyles.subsectionCopy}>Pending offline transactions remain in this browser and are not encrypted by Buhay. Anyone with access to this browser may be able to read them. Trust only a personal device. Logging out attempts to sync pending entries and asks before discarding remaining records.</p>
        <div role="status" aria-live="polite">
          <p>{offlineStatus.trusted ? 'Offline saving is enabled on this browser.' : 'Offline saving requires your permission.'} {online ? 'Online.' : 'Offline.'}</p>
          <p>Pending local records for this account: {offlineStatus.count}.</p>
          {offlineStatus.unknown && <p>Some older offline data could not be safely identified.</p>}
          {offlineStatus.held && <p>Offline synchronization is paused after an incomplete account cleanup. Existing pending records have been retained.</p>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {offlineStatus.trusted && <button type="button" className={settStyles.btnExport} disabled={busy || offlineStatus.busy} onClick={() => runPrivacyAction(() => revokeOfflineDeviceTrust(user.uid))}>Disable future offline saving</button>}
          {offlineStatus.held && <button type="button" className={settStyles.btnExport} disabled={busy || offlineStatus.busy} onClick={() => runPrivacyAction(() => resumeOfflineSync(user.uid, data?.accounts || []))}>Review and resume pending sync</button>}
          {!!offlineStatus.count && !offlineStatus.held && <button type="button" className={settStyles.btnExport} disabled={busy || offlineStatus.busy || !online} onClick={() => runPrivacyAction(() => processOfflineQueue(user.uid, data?.accounts || []))}>Sync pending records</button>}
        </div>
      </div>

      {legalMsg.text && (
        <div className={`${settStyles.statusBanner} ${legalMsg.ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`}>
          {legalMsg.text}
        </div>
      )}

      <div className={settStyles.preferenceRow}>
        <div>
          <div className={settStyles.preferenceTitle}>Privacy Policy</div>
          <div className={settStyles.preferenceMeta}>How Buhay stores, exports, restores, and deletes your account and app data.</div>
        </div>
        <Link className={settStyles.btnExportLink} to="/privacy">Open policy</Link>
      </div>

      <div className={settStyles.preferenceRow} style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
        <div>
          <div className={settStyles.preferenceTitle}>Terms of Use</div>
          <div className={settStyles.preferenceMeta}>What Buhay provides, what it does not provide, and the responsibilities that come with using it.</div>
        </div>
        <Link className={settStyles.btnExportLink} to="/terms">Open terms</Link>
      </div>

      <div className={settStyles.preferenceRow} style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
        <div>
          <div className={settStyles.preferenceTitle}>Privacy contact</div>
          <div className={settStyles.preferenceMeta}>
            Buhay is operated by {LEGAL_OPERATOR_NAME}. Email{' '}
            <a className={settStyles.inlineLink} href={LEGAL_CONTACT_HREF}>{LEGAL_CONTACT_EMAIL}</a>{' '}
            for privacy requests, account data questions, or support.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a className={settStyles.btnExportLink} href={LEGAL_CONTACT_HREF}>Email</a>
          <button className={settStyles.btnExport} onClick={handleCopyLegalEmail}>Copy email</button>
        </div>
      </div>
    </div>
  )
}
