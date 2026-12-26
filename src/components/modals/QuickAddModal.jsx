import { useRef, useState } from 'react'
import styles from '../../pages/AppShell.module.css'
import QuickAdd from '../../pages/QuickAdd'
import { canDismissTransactionComposer } from '../../lib/transactionComposerState'

export function QuickAddModal({
  quickAddSheet,
  closeQuickAdd,
  quickAddDialogLabel,
  user,
  profile,
  data,
  symbol,
  quickAddDefaultDate,
  handleQuickAddTypeChange
}) {
  // The child and sheet chrome use the same synchronous lock. React's busy
  // state disables the close control, while the ref also covers batched clicks.
  const submitLockRef = useRef(false)
  const [saving, setSaving] = useState(false)
  function requestClose() {
    if (canDismissTransactionComposer(submitLockRef)) closeQuickAdd()
  }

  if (!quickAddSheet.open) return null

  return (
    <>
      <div className={styles.quickAddBackdrop} onClick={requestClose} aria-hidden="true" />
      <div className={styles.quickAddLayer}>
        <div
          className={styles.quickAddSheet}
          role="dialog"
          aria-modal="true"
          aria-busy={saving}
          aria-label={quickAddDialogLabel}
        >
          <div className={styles.quickAddHeader}>
            <div>
              <div className={styles.quickAddEyebrow}>Quick add</div>
              <div className={styles.quickAddTitle} id="quick-add-title">
                {quickAddSheet.type === 'income' ? 'Add income' : 'Add expense'}
              </div>
            </div>
            <button type="button" className={styles.quickAddClose} onClick={requestClose} disabled={saving} aria-label="Close quick add">✕</button>
          </div>
          <QuickAdd
            user={user}
            profile={profile}
            accounts={data.accounts}
            debts={data.debts}
            symbol={symbol}
            defaultType={quickAddSheet.type}
            defaultDate={quickAddDefaultDate}
            initialEntry={quickAddSheet.initialEntry}
            onTypeChange={handleQuickAddTypeChange}
            submitLockRef={submitLockRef}
            onSavingChange={setSaving}
            onClose={requestClose}
            onSaved={closeQuickAdd}
          />
        </div>
      </div>
    </>
  )
}
