import { useEffect, useState } from 'react'
import { signOut } from 'firebase/auth'
import { auth } from '../../lib/firebase'
import { createAccountFeedback } from '../../lib/appFeedback'
import { getOfflineDeviceStatus, revokeOfflineDeviceTrust, resumeOfflineSync, withOfflineQueueLogout } from '../../lib/offlineQueue'
import styles from '../../pages/Page.module.css'
import settStyles from '../../pages/Settings.module.css'

export default function SettingsAboutFooter({ ctx }) {
  const {
    feedbackSaved, openFeedback,
    VERSION, currentDisplayName, user, data,
    DONATION_WALLETS, donationMsg, handleCopyWallet,
  } = ctx
  const { notifyApp } = createAccountFeedback(user?.uid)

  const [offlineStatus, setOfflineStatus] = useState(() => getOfflineDeviceStatus(user?.uid))
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const refresh = () => setOfflineStatus(getOfflineDeviceStatus(user?.uid))
    refresh()
    window.addEventListener('storage', refresh)
    window.addEventListener('buhay:offline-queue-changed', refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener('buhay:offline-queue-changed', refresh)
    }
  }, [user?.uid])

  async function runPrivacyAction(action) {
    if (busy) return
    setBusy(true)
    try { await action() }
    catch (error) {
      notifyApp({ title: 'Offline privacy action incomplete', message: error?.message || 'Please try again.', tone: 'error' })
    } finally { setBusy(false) }
  }

  return (
    <div className={`${styles.card} ${settStyles.surfaceCard} ${settStyles.fullSpanCard}`}>
      {feedbackSaved && <div className={settStyles.feedbackSaved}>{feedbackSaved}</div>}

      <div className={settStyles.subsection} style={{ marginTop: 0, paddingTop: 0, borderTop: 'none' }}>
        <div className={settStyles.subsectionTitle}>Feedback</div>
        <p className={settStyles.subsectionCopy}>Share ideas, report issues, rate the app, or leave a testimonial.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className={settStyles.btnExport} onClick={() => openFeedback('feedback')}>💡 Send Feedback</button>
          <button type="button" className={settStyles.btnExport} onClick={() => openFeedback('bug')}>🐛 Report a Bug</button>
          <button type="button" className={settStyles.btnExport} onClick={() => openFeedback('rating')}>⭐ Rate Buhay</button>
          <button type="button" className={settStyles.btnExport} onClick={() => openFeedback('testimonial')}>💬 Testimonial</button>
        </div>
      </div>

      <details className={settStyles.inlineDisclosure} style={{ marginTop: 12 }}>
        <summary className={settStyles.inlineDisclosureSummary}>
          <span>About Buhay</span>
          <small>Version, brand, and the account you are using.</small>
        </summary>
        <div className={settStyles.inlineDisclosureBody}>
          <div className={settStyles.aboutBlock}>
            <div className={settStyles.aboutLogo}>Buhay</div>
            <div className={settStyles.aboutTagline}>Bawat araw, mas malinaw.</div>
            <div className={settStyles.aboutMeta}>Version {VERSION}</div>
            <div className={settStyles.aboutDesc}>
              A private, calm personal finance and cashflow cockpit built with clarity and warmth.
            </div>
            <div className={settStyles.aboutUser}>Logged in as <strong>{currentDisplayName || user.email}</strong></div>
          </div>
        </div>
      </details>

      <details className={settStyles.inlineDisclosure} style={{ marginTop: 12 }}>
        <summary className={settStyles.inlineDisclosureSummary}>
          <span>Support Buhay</span>
          <small>Optional tip &amp; crypto options to fuel development.</small>
        </summary>
        <div className={settStyles.inlineDisclosureBody}>
          <p className={settStyles.subsectionCopy}>If Buhay helps your daily workflow, you can support development with a coffee or crypto tip below.</p>
          {donationMsg.text && (
            <div className={`${settStyles.statusBanner} ${donationMsg.ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`}>
              {donationMsg.text}
            </div>
          )}
          <div className={settStyles.donateGrid}>
            {DONATION_WALLETS.map(wallet => (
              <div key={wallet.key} className={settStyles.donateCard}>
                <div className={settStyles.donateTop}>
                  <div>
                    <div className={settStyles.donateTitle}>{wallet.title}</div>
                    <div className={settStyles.donateMeta}>{wallet.shortTitle} wallet</div>
                  </div>
                  <button className={settStyles.btnExport} onClick={() => ctx.handleCopyWallet(wallet.title, wallet.address)}>
                    Copy
                  </button>
                </div>
                <div className={settStyles.donateAddress}>{wallet.address}</div>
              </div>
            ))}
          </div>
        </div>
      </details>

      <details className={settStyles.inlineDisclosure} style={{ marginTop: 12 }}>
        <summary className={settStyles.inlineDisclosureSummary}>
          <span>Offline device privacy</span>
          <small>{offlineStatus.trusted ? 'Offline saving enabled on this browser' : 'Offline saving requires your permission'}</small>
        </summary>
        <div className={settStyles.inlineDisclosureBody}>
          <p className={settStyles.subsectionCopy}>Pending offline transactions remain in this browser and are not encrypted by Buhay. Anyone with access to this browser may be able to read them. Only trust a personal device. Logging out attempts to sync pending entries and asks before discarding any remaining records.</p>
          {!!offlineStatus.count && <p>Pending local records for this account: {offlineStatus.count}.</p>}
          {offlineStatus.unknown && <p>Some older offline data could not be safely identified.</p>}
          {offlineStatus.trusted && <button type="button" className={settStyles.btnExport} disabled={busy} onClick={() => runPrivacyAction(() => revokeOfflineDeviceTrust(user.uid))}>Disable future offline saving</button>}
          {offlineStatus.held && (
            <div>
              <p>Offline synchronization is paused after an incomplete account cleanup. Existing pending records have been retained.</p>
              <button type="button" className={settStyles.btnExport} disabled={busy} onClick={() => runPrivacyAction(() => resumeOfflineSync(user.uid, data?.accounts || []))}>Review and resume pending sync</button>
            </div>
          )}
        </div>
      </details>

      <div style={{ marginTop: 16 }}>
        <button
          className={settStyles.logoutButton}
          disabled={busy}
          onClick={() => runPrivacyAction(() => withOfflineQueueLogout(user.uid, data?.accounts || [], () => signOut(auth)))}
        >
          Log out
        </button>
      </div>
    </div>
  )
}
