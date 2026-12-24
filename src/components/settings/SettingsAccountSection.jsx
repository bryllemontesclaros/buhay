import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import styles from '../../pages/Page.module.css'
import settStyles from '../../pages/Settings.module.css'

export default function SettingsAccountSection({ ctx }) {
  const {
    accountForm, setAccountField, accountMsg, accountSaving,
    handleSaveAccountProfile, handleSendVerification, emailVerified, verifySending,
    handleChangeEmail, pwForm, setPwForm, pwMsg, pwLoading, handleChangePassword,
    currentEmail, currentDisplayName,
  } = ctx

  return (
    <div className={`${styles.card} ${settStyles.surfaceCard}`}>
      <div className={settStyles.sectionHeader}>
        <div className={settStyles.sectionHeaderCopy}>
          <div className={settStyles.sectionEyebrow}>Account</div>
          <div className={settStyles.sectionTitleRow}>
            <div className={settStyles.sectionTitle}>Account &amp; security</div>
          </div>
          <p className={settStyles.sectionCopy}>
            Update your name, confirm your email, and handle sensitive account changes in one place.
          </p>
        </div>
      </div>

      {accountMsg.text && (
        <div className={`${settStyles.statusBanner} ${accountMsg.ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`}>
          {accountMsg.text}
        </div>
      )}

      <div className={`${styles.formRow} ${styles.col2}`} style={{ marginBottom: 12 }}>
        <div className={styles.formGroup}>
          <label>Display name</label>
          <input
            value={accountForm.displayName}
            onChange={event => setAccountField('displayName', event.target.value)}
            placeholder="Your name"
          />
        </div>
        <div className={styles.formGroup}>
          <label>Current email</label>
          <input value={currentEmail} readOnly />
        </div>
      </div>

      <div className={settStyles.preferenceRow} style={{ marginBottom: '1rem' }}>
        <div>
          <div className={settStyles.preferenceTitle}>Email verification</div>
          <div className={settStyles.preferenceMeta}>A verified email makes recovery and account changes safer.</div>
        </div>
        <div className={settStyles.inlineActions}>
          <span className={`${settStyles.statusPill} ${emailVerified ? settStyles.statusPillOk : settStyles.statusPillWarn}`}>
            {emailVerified ? 'Verified' : 'Unverified'}
          </span>
          {!emailVerified && (
            <button className={settStyles.btnExport} onClick={handleSendVerification} disabled={verifySending}>
              {verifySending ? 'Sending...' : 'Send verification link'}
            </button>
          )}
        </div>
      </div>

      <div className={settStyles.actionRow}>
        <button
          className={`${styles.btnAdd} ${settStyles.inlinePrimary}`}
          onClick={handleSaveAccountProfile}
          disabled={accountSaving}
        >
          {accountSaving ? 'Saving...' : 'Save display name'}
        </button>
      </div>

      <div className={settStyles.subsection}>
        <div className={settStyles.subsectionTitle}>Change email</div>
        <p className={settStyles.subsectionCopy}>
          We will verify the new address before the change goes through.
        </p>
        <div className={`${styles.formRow} ${styles.col2}`} style={{ marginBottom: 12 }}>
          <div className={styles.formGroup}>
            <label>New email</label>
            <input
              type="email"
              placeholder="new@email.com"
              value={accountForm.newEmail}
              onChange={event => setAccountField('newEmail', event.target.value)}
            />
          </div>
          <div className={styles.formGroup}>
            <label>Current password</label>
            <input
              type="password"
              placeholder="Required to confirm this change"
              value={accountForm.password}
              onChange={event => setAccountField('password', event.target.value)}
            />
          </div>
        </div>
        <button
          className={`${styles.btnAdd} ${settStyles.inlinePrimary}`}
          onClick={handleChangeEmail}
          disabled={accountSaving}
        >
          {accountSaving ? 'Updating...' : 'Update email'}
        </button>
      </div>

      <details className={settStyles.inlineDisclosure}>
        <summary className={settStyles.inlineDisclosureSummary}>
          <span>Change password</span>
          <small>Open this only when you want to change your password.</small>
        </summary>
        <div className={settStyles.inlineDisclosureBody}>
          {pwMsg.text && (
            <div className={`${settStyles.statusBanner} ${pwMsg.ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`} style={{ marginBottom: 12 }}>
              {pwMsg.text}
            </div>
          )}
          <div className={`${styles.formRow} ${styles.col3}`} style={{ marginBottom: 12 }}>
            <div className={styles.formGroup}>
              <label>Current password</label>
              <input
                type="password"
                placeholder="••••••••"
                value={pwForm.current}
                onChange={event => setPwForm(current => ({ ...current, current: event.target.value }))}
              />
            </div>
            <div className={styles.formGroup}>
              <label>New password</label>
              <input
                type="password"
                placeholder="Min. 6 characters"
                value={pwForm.next}
                onChange={event => setPwForm(current => ({ ...current, next: event.target.value }))}
              />
            </div>
            <div className={styles.formGroup}>
              <label>Confirm new password</label>
              <input
                type="password"
                placeholder="••••••••"
                value={pwForm.confirm}
                onChange={event => setPwForm(current => ({ ...current, confirm: event.target.value }))}
              />
            </div>
          </div>
          <button
            className={`${styles.btnAdd} ${settStyles.inlinePrimary}`}
            onClick={handleChangePassword}
            disabled={pwLoading}
          >
            {pwLoading ? 'Updating...' : 'Update password'}
          </button>
        </div>
      </details>
    </div>
  )
}
