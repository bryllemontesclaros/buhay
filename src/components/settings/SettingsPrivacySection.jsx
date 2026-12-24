import { Link } from 'react-router-dom'
import styles from '../../pages/Page.module.css'
import settStyles from '../../pages/Settings.module.css'

export default function SettingsPrivacySection({ ctx }) {
  const { legalMsg, handleCopyLegalEmail, LEGAL_OPERATOR_NAME, LEGAL_CONTACT_EMAIL, LEGAL_CONTACT_HREF } = ctx

  return (
    <div className={`${styles.card} ${settStyles.surfaceCard}`}>
      <div className={settStyles.sectionHeader}>
        <div className={settStyles.sectionHeaderCopy}>
          <div className={settStyles.sectionEyebrow}>Trust</div>
          <div className={settStyles.sectionTitleRow}>
            <div className={settStyles.sectionTitle}>Legal &amp; privacy</div>
          </div>
          <p className={settStyles.sectionCopy}>Read the policy, review your rights, and get privacy help when you need it.</p>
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
