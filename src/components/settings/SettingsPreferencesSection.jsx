import styles from '../../pages/Page.module.css'
import settStyles from '../../pages/Settings.module.css'

export default function SettingsPreferencesSection({ ctx }) {
  const {
    notificationPrefs, handleNotificationToggle, notifMsg,
    profileForm, setPF, profileSaved, handleSaveProfile,
    NOTIFICATION_OPTIONS, s,
  } = ctx

  return (
    <>
      <div className={`${styles.card} ${settStyles.surfaceCard}`}>
        <div className={settStyles.sectionHeader}>
          <div className={settStyles.sectionHeaderCopy}>
            <div className={settStyles.sectionEyebrow}>Alerts</div>
            <div className={settStyles.sectionTitleRow}>
              <div className={settStyles.sectionTitle}>Notifications</div>
            </div>
            <p className={settStyles.sectionCopy}>Choose which in-app alerts Buhay can show.</p>
          </div>
        </div>

        {notifMsg.text && (
          <div className={`${settStyles.statusBanner} ${notifMsg.ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`}>
            {notifMsg.text}
          </div>
        )}

        {NOTIFICATION_OPTIONS.map(option => (
          <div
            key={option.key}
            className={settStyles.preferenceRow}
            style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}
          >
            <div>
              <div className={settStyles.preferenceTitle}>{option.title}</div>
              <div className={settStyles.preferenceMeta}>{option.desc}</div>
            </div>
            <button
              type="button"
              onClick={() => handleNotificationToggle(option.key)}
              disabled={false}
              className={`${settStyles.toggleButton} ${notificationPrefs[option.key] ? settStyles.toggleButtonActive : ''}`}
            >
              {notificationPrefs[option.key] ? 'On' : 'Off'}
            </button>
          </div>
        ))}
      </div>

      <div className={`${styles.card} ${settStyles.surfaceCard}`}>
        <div className={settStyles.sectionHeader}>
          <div className={settStyles.sectionHeaderCopy}>
            <div className={settStyles.sectionEyebrow}>Currency</div>
            <div className={settStyles.sectionTitleRow}>
              <div className={settStyles.sectionTitle}>Currency preference</div>
            </div>
            <p className={settStyles.sectionCopy}>Choose the currency Buhay uses across your money records.</p>
          </div>
        </div>

        <div className={styles.formGroup} style={{ marginBottom: '1.25rem' }}>
          <label>Currency</label>
          <select value={profileForm.currency} onChange={event => setPF('currency', event.target.value)}>
            {ctx.CURRENCIES.map(currency => (
              <option key={currency.code} value={currency.code}>
                {currency.symbol} — {currency.label}
              </option>
            ))}
          </select>
        </div>

        {profileSaved && (
          <div className={`${settStyles.statusBanner} ${settStyles.statusBannerOk}`}>
            ✓ Profile saved.
          </div>
        )}

        <button className={`${styles.btnAdd} ${settStyles.inlinePrimary}`} onClick={handleSaveProfile}>
          Save profile
        </button>
      </div>
    </>
  )
}
