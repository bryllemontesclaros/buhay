import calStyles from '../../pages/Calendar.module.css'
import { getBuhayTransactionLifecycle } from '../../lib/finance'
import { fmt, today } from '../../lib/utils'

export function DayTxRow({
  t,
  s,
  privacyMode,
  onEdit,
  onDelete,
  onTogglePaymentStatus,
  onSettleProjectedNow,
  onOpenRecurringDateEditor,
  onLogProjected,
  onEditRecurrence,
  recurringActionPending = false,
  locked = false,
  accountLabel = '',
  animationDelay = '0ms',
}) {
  if (!t) return null
  const isIncome = t?.type === 'income'
  const lifecycle = getBuhayTransactionLifecycle(t || {}, today())
  const isPaid = lifecycle.paid
  const isProjected = lifecycle.projected
  const isAutoPaidBill = Boolean(
    t._autoPaidBill || (t._projected && String(t.cat || '').trim().toLowerCase() === 'bills'),
  )
  const classification = [t.cat, t.subcat].filter(Boolean).join(' · ')
  const metaParts = [
    classification || t.cat,
    accountLabel,
    t.recur ? `every ${t.recur}` : null,
  ].filter(Boolean)
  const metaSubtitle = metaParts.join(' · ')

  return (
    <div
      className={`${calStyles.txRow} ${calStyles.dayTxRowStaggered} ${isPaid ? '' : calStyles.txRowUnpaid} ${isProjected ? calStyles.projectedTxRow : ''}`}
      style={{ animationDelay }}
    >
      <div className={calStyles.txLeft}>
        <div
          className={calStyles.txIcon}
          style={{
            background: isIncome ? 'color-mix(in srgb, #30d158 16%, transparent)' : 'color-mix(in srgb, #ff453a 16%, transparent)',
            color: isIncome ? '#30d158' : '#ff453a',
          }}
        >
          {isIncome ? '+' : '−'}
        </div>
        <div className={calStyles.txInfoBlock}>
          <div className={calStyles.txDesc}>
            {t.desc || t.cat}
            {t._projected && <span className={calStyles.projBadge}>{isAutoPaidBill ? 'scheduled' : 'recurring'}</span>}
          </div>
          <div className={calStyles.txMeta} title={metaSubtitle}>
            {metaSubtitle}
          </div>
        </div>
      </div>
      <div className={`${calStyles.txRight} ${isProjected ? calStyles.projectedTxRight : ''}`}>
        <div className={`${calStyles.txAmount} ${privacyMode ? calStyles.privacyValueInline : ''} ${isProjected ? calStyles.projectedTxAmount : ''}`} style={{ color: privacyMode ? 'var(--text3)' : (isIncome ? '#30d158' : '#ff453a') }}>
          {privacyMode ? 'Hidden' : `${isIncome ? '+' : '−'}${fmt(t.amount, s)}`}
        </div>
        {t._projected && !isAutoPaidBill ? (
          <div className={calStyles.projectedActionStack}>
            <div className={calStyles.projectedActionRowPrimary}>
              <button
                type="button"
                className={`${calStyles.logBtn} ${calStyles.primaryProjectedBtn}`}
                onClick={() => onSettleProjectedNow?.(t)}
                aria-label={`${isIncome ? 'Record' : 'Pay'} ${t.desc || t.cat} now`}
                disabled={locked || recurringActionPending}
                style={recurringActionPending
                  ? undefined
                  : (t.date && t.date > new Date().toISOString().slice(0, 10))
                    ? {
                      background: 'var(--surface2)',
                      borderColor: 'var(--border)',
                      color: 'var(--text2)',
                    }
                    : {
                      background: isIncome ? '#30d158' : '#ff453a',
                      borderColor: isIncome ? '#30d158' : '#ff453a',
                      color: '#ffffff',
                    }}
              >
                {recurringActionPending ? 'Saving...' : (t.date && t.date > new Date().toISOString().slice(0, 10)) ? (isIncome ? 'Record' : 'Mark paid') : (isIncome ? 'Record now' : 'Pay now')}
              </button>
            </div>
            <details className={calStyles.txActionDetails}>
              <summary className={calStyles.txActionSummary}>
                <span>More options</span>
                <small>Change date or recurrence</small>
              </summary>
              <div className={calStyles.txActionGrid}>
                <button
                  type="button"
                  className={`${calStyles.logBtn} ${calStyles.secondaryProjectedBtn}`}
                  onClick={() => onOpenRecurringDateEditor?.(t)}
                  aria-label={`Choose another date for ${t.desc || t.cat}`}
                  disabled={locked || recurringActionPending}
                >
                  Choose date
                </button>
                <button
                  type="button"
                  className={`${calStyles.logBtn} ${calStyles.tertiaryProjectedBtn}`}
                  onClick={() => onLogProjected?.(t)}
                  aria-label={`Keep the scheduled date for ${t.desc || t.cat}`}
                  disabled={locked || recurringActionPending}
                >
                  Keep due date
                </button>
                <button
                  type="button"
                  className={calStyles.recurBtn}
                  onClick={() => onEditRecurrence?.(t)}
                  aria-label={`Edit recurrence for ${t.desc || t.cat}`}
                  disabled={locked || recurringActionPending}
                >
                  Edit recurrence
                </button>
              </div>
            </details>
          </div>
        ) : (
          <div className={calStyles.txActions}>
            <button
              type="button"
              className={`${calStyles.statusBtn} ${isPaid ? calStyles.statusBtnPaid : calStyles.statusBtnUnpaid}`}
              onClick={() => onTogglePaymentStatus(t)}
              aria-label={`${isPaid ? 'Mark unpaid' : 'Mark paid'} for ${t.desc || t.cat}`}
              disabled={locked}
            >
              {isPaid ? 'Paid' : 'Unpaid'}
            </button>
            <button
              type="button"
              className={calStyles.editBtn}
              onClick={() => onEdit(t)}
              aria-label={`Edit ${t.desc || t.cat}`}
              title="Edit transaction"
              disabled={locked}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
            <button
              type="button"
              className={calStyles.delBtnSm}
              onClick={() => onDelete(t)}
              aria-label={`Delete ${t.desc || t.cat}`}
              title="Delete transaction"
              disabled={locked}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
