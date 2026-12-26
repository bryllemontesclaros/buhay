import styles from '../../pages/Page.module.css'
import settStyles from '../../pages/Settings.module.css'

export default function SettingsDangerSection({ ctx }) {
  const {
    resetDone, resetting, handleReset,
    deleteAccountForm, setDeleteAccountForm, deleteAccountMsg, deleteAccountLoading, handleDeleteAccount, recoveryOnly, recoveryState,
  } = ctx

  const deleting = deleteAccountLoading || recoveryState === 'active'
  return (
    <>
      {!recoveryOnly && <div className={`${styles.card} ${settStyles.surfaceCard} ${settStyles.dangerCard}`}>
        <div className={settStyles.sectionHeader}>
          <div className={settStyles.sectionHeaderCopy}>
            <div className={settStyles.sectionEyebrow}>Danger zone</div>
            <div className={settStyles.sectionTitleRow}>
              <div className={settStyles.sectionTitle}>Reset all financial records</div>
              <span className={settStyles.sectionBadge}>Irreversible</span>
            </div>
            <p className={settStyles.sectionCopy}>
              This permanently deletes your transactions, receipts, accounts, bills, budgets, and savings goals. Your account login stays active.
            </p>
          </div>
        </div>

        {resetDone && (
          <div className={`${settStyles.statusBanner} ${settStyles.statusBannerOk}`}>
            ✓ Financial records have been reset successfully.
          </div>
        )}
        <button
          className={`${settStyles.btnReset} ${settStyles.btnResetWide}`}
          onClick={handleReset}
          disabled={resetting}
        >
          {resetting ? 'Resetting...' : 'Reset all financial data'}
        </button>
      </div>}

      <div className={`${styles.card} ${settStyles.surfaceCard} ${settStyles.dangerCard}`}>
        <div className={settStyles.sectionHeader}>
          <div className={settStyles.sectionHeaderCopy}>
            <div className={settStyles.sectionEyebrow}>Danger zone</div>
            <div className={settStyles.sectionTitleRow}>
              <div className={settStyles.sectionTitle}>{recoveryOnly ? 'Resume account deletion' : 'Delete account and all data'}</div>
              <span className={settStyles.sectionBadge}>Irreversible</span>
            </div>
            <p className={settStyles.sectionCopy}>
              {recoveryOnly ? 'Account deletion can be retried safely. Enter your current password and confirm again.' : 'This permanently removes your Buhay account, saved profile, app records, and feedback.'}
            </p>
          </div>
        </div>

        {deleteAccountMsg.text && (
          <div className={`${settStyles.statusBanner} ${deleteAccountMsg.ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`}>
            {deleteAccountMsg.text}
          </div>
        )}

        <div className={`${styles.formRow} ${styles.col2}`} style={{ marginBottom: 12 }}>
          <div className={styles.formGroup}>
            <label>Current password</label>
            <input
              type="password"
              disabled={deleting}
              autoComplete="current-password"
              placeholder="Required to delete your account"
              value={deleteAccountForm.password}
              onChange={event => setDeleteAccountForm(current => ({ ...current, password: event.target.value }))}
            />
          </div>
          <div className={styles.formGroup}>
            <label>Type DELETE to confirm</label>
            <input
              type="text"
              disabled={deleting}
              placeholder="DELETE"
              value={deleteAccountForm.confirmText}
              onChange={event => setDeleteAccountForm(current => ({ ...current, confirmText: event.target.value }))}
            />
          </div>
        </div>

        <button
          className={`${settStyles.btnReset} ${settStyles.btnResetWide}`}
          onClick={handleDeleteAccount}
          disabled={deleting}
        >
          {deleting ? 'Deleting account...' : recoveryOnly ? 'Retry account deletion' : 'Delete account and all data'}
        </button>
      </div>
    </>
  )
}
