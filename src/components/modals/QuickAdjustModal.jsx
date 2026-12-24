import React from 'react'
import ModalShell from '../ui/ModalShell'
import accStyles from '../../pages/Accounts.module.css'

function sanitizeBalanceInput(raw) {
  let next = String(raw || '').replace(/[^0-9.,-]/g, '')
  if (next.includes(',') && next.includes('.')) {
    next = next.replace(/,/g, '')
  } else {
    next = next.replace(',', '.')
  }
  if (!/^-?\d*\.?\d*$/.test(next)) return null
  return next
}

export default function QuickAdjustModal({
  adjustTarget,
  onClose,
  adjustNewBalance,
  setAdjustNewBalance,
  adjustLogToHistory,
  setAdjustLogToHistory,
  adjustSaving,
  handleAdjustSubmit,
  s,
  fmt,
  money
}) {
  const parsed = parseFloat(adjustNewBalance)
  const hasNumber = adjustNewBalance !== '' && !isNaN(parsed)
  const diff = hasNumber ? parsed - Number(adjustTarget?.balance || 0) : 0
  const isCreditAccount = adjustTarget?.type === 'Credit Card'

  function handleChange(e) {
    const next = sanitizeBalanceInput(e.target.value)
    if (next !== null) setAdjustNewBalance(next)
  }

  function toggleSign() {
    if (!adjustNewBalance) return
    setAdjustNewBalance(adjustNewBalance.startsWith('-') ? adjustNewBalance.slice(1) : `-${adjustNewBalance}`)
  }

  return (
    <ModalShell
      isOpen={Boolean(adjustTarget)}
      onClose={onClose}
      title={adjustTarget ? `Adjust ${adjustTarget.name}` : 'Quick Reconcile'}
      overlayClassName={accStyles.modalOverlay}
      className={`${accStyles.modalCard} ${accStyles.adjustModalCard}`}
    >
      {({ titleId }) => (
        <>
          <div className={accStyles.bottomSheetHandle} />
          <div className={accStyles.modalHeader}>
            <div>
              <div className={accStyles.modalEyebrow}>Quick Reconcile</div>
              <div id={titleId} className={accStyles.modalTitle}>Adjust {adjustTarget?.name}</div>
            </div>
            <button type="button" className={accStyles.modalClose} onClick={onClose} aria-label="Close adjust modal">✕</button>
          </div>

          <form onSubmit={handleAdjustSubmit} className={accStyles.modalBody}>
            <div className={accStyles.adjustCurrentStrip}>
              <span className={accStyles.adjustCurrentLabel}>Current recorded balance:</span>
              <strong className={accStyles.adjustCurrentVal}>{money(adjustTarget?.balance || 0)}</strong>
            </div>

            <div className={accStyles.field}>
              <label className={accStyles.fieldLabel} htmlFor="adjust-bal-input">
                Actual current balance in real life ({s})
              </label>
              <div className={accStyles.adjustInputRow}>
                <input
                  id="adjust-bal-input"
                  type="text"
                  inputMode="decimal"
                  enterKeyHint="done"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className={accStyles.fieldInputBig}
                  placeholder="0.00"
                  value={adjustNewBalance}
                  onChange={handleChange}
                  autoFocus
                />
                {isCreditAccount && (
                  <button
                    type="button"
                    className={accStyles.adjustSignToggle}
                    onClick={toggleSign}
                    aria-label="Toggle negative balance"
                    title="Toggle negative balance"
                  >
                    ±
                  </button>
                )}
              </div>
            </div>

            {hasNumber && (
              <div className={accStyles.adjustDiffStrip}>
                <span>Difference:</span>
                <strong className={diff >= 0 ? accStyles.diffPositive : accStyles.diffNegative}>
                  {diff >= 0 ? '+' : ''}
                  {fmt(diff, s)}
                </strong>
              </div>
            )}

            {hasNumber && diff !== 0 && (
              <label className={accStyles.reconcileLedgerCheck}>
                <input
                  type="checkbox"
                  className={accStyles.reconcileCheckbox}
                  checked={adjustLogToHistory}
                  onChange={e => setAdjustLogToHistory(e.target.checked)}
                />
                <div className={accStyles.reconcileCheckCopy}>
                  <span className={accStyles.reconcileCheckTitle}>Log difference in Transaction History</span>
                  <span className={accStyles.reconcileCheckSub}>
                    Automatically logs an adjustment entry so cashflow reports stay balanced
                  </span>
                </div>
              </label>
            )}

            <div className={accStyles.modalActions}>
              <button type="button" className={accStyles.btnSecondary} onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className={accStyles.btnPrimary} disabled={adjustSaving}>
                {adjustSaving ? 'Updating…' : 'Save Balance'}
              </button>
            </div>
          </form>
        </>
      )}
    </ModalShell>
  )
}
