import { Link } from 'react-router-dom'
import styles from '../../pages/Page.module.css'
import settStyles from '../../pages/Settings.module.css'

export default function SettingsDataSection({ ctx }) {
  const {
    showStatementModal, setShowStatementModal,
    exportDone, exportCSV, jsonExportDone, exportJSON,
    restoreInputRef, handleRestoreFile, restoreMsg, restorePreview,
    restoreMode, setRestoreMode, restoreExportedAt, restoreLoading, handleRestoreBackup, backupBusy,
    money, data, totalTx, savingsTotal, s,
    BACKUP_COLLECTIONS,
  } = ctx

  return (
    <div className={`${styles.card} ${settStyles.surfaceCard} ${settStyles.fullSpanCard}`}>
      <div className={settStyles.sectionHeader}>
        <div className={settStyles.sectionHeaderCopy}>
          <div className={settStyles.sectionEyebrow}>Reports &amp; Backup</div>
          <div className={settStyles.sectionTitleRow}>
            <div className={settStyles.sectionTitle}>Financial Reports &amp; Backups</div>
          </div>
          <p className={settStyles.sectionCopy}>
            Generate comprehensive financial statements, download structured spreadsheets, or create portable backups.
          </p>
        </div>
      </div>

      <div className={settStyles.actionCluster}>
        <button type="button" className={settStyles.btnReportPrimary} onClick={() => setShowStatementModal(true)}>
          📄 View Financial Statement (Print / PDF)
        </button>
        <button type="button" className={settStyles.btnExport} onClick={exportCSV} disabled={backupBusy}>
          {exportDone ? '✓ CSV Downloaded' : '📊 Download Structured CSV'}
        </button>
        <button type="button" className={settStyles.btnExport} onClick={exportJSON} disabled={backupBusy}>
          {jsonExportDone ? '✓ JSON Saved' : '💾 Export JSON Backup'}
        </button>
      </div>

      <div className={settStyles.subsection}>
        <div className={settStyles.subsectionTitle}>Restore backup</div>
        <p className={settStyles.subsectionCopy}>
          Upload a Buhay JSON backup, review it, then merge it with current data or replace current data.
        </p>

        {restoreMsg.text && (
          <div className={`${settStyles.statusBanner} ${restoreMsg.ok ? settStyles.statusBannerOk : settStyles.statusBannerError}`}>
            {restoreMsg.text}
          </div>
        )}

        <input
          ref={restoreInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleRestoreFile}
          disabled={backupBusy}
          style={{ display: 'none' }}
        />

        <div className={settStyles.preferenceRow}>
          <div>
            <div className={settStyles.preferenceTitle}>Backup file</div>
            <div className={settStyles.preferenceMeta}>Use a JSON backup exported from Buhay.</div>
          </div>
          <button className={settStyles.btnExport} onClick={() => restoreInputRef.current?.click()} disabled={backupBusy}>
            Upload JSON backup
          </button>
        </div>

        {restorePreview && (
          <>
            <div className={settStyles.restoreLoadedCard}>
              <div className={settStyles.restoreLoadedLabel}>Loaded backup</div>
              <div className={settStyles.restoreLoadedName}>{restorePreview.fileName}</div>
              {restoreExportedAt && (
                <div className={settStyles.restoreLoadedMeta}>Exported {restoreExportedAt}</div>
              )}
            </div>

            <div className={settStyles.restoreModeRow}>
              <button
                type="button"
                className={`${settStyles.modeButton} ${restoreMode === 'merge' ? settStyles.modeButtonActive : ''}`}
                onClick={() => setRestoreMode('merge')}
                disabled={backupBusy}
              >
                Merge with current data
              </button>
              <button
                type="button"
                className={`${settStyles.modeButton} ${restoreMode === 'replace' ? settStyles.modeButtonActive : ''}`}
                onClick={() => setRestoreMode('replace')}
                disabled={backupBusy}
              >
                Replace current data
              </button>
            </div>

            <div className={settStyles.summaryGrid} style={{ marginTop: 12 }}>
              {restorePreview.summary.map(item => (
                <div key={item.key} className={settStyles.summaryItem}>
                  <div className={settStyles.summaryVal}>{item.count}</div>
                  <div className={settStyles.summaryLabel}>{item.label}</div>
                </div>
              ))}
            </div>

            <div className={settStyles.actionRow} style={{ marginTop: 12 }}>
              <button
                className={`${styles.btnAdd} ${settStyles.inlinePrimary}`}
                onClick={handleRestoreBackup}
                disabled={backupBusy || restoreLoading}
              >
                {restoreLoading ? 'Restoring...' : restoreMode === 'replace' ? 'Restore and replace' : 'Restore and merge'}
              </button>
            </div>
          </>
        )}
      </div>

      <details className={settStyles.inlineDisclosure}>
        <summary className={settStyles.inlineDisclosureSummary}>
          <span>View stored data</span>
          <small>See what is currently saved in this account.</small>
        </summary>
        <div className={settStyles.inlineDisclosureBody}>
          <div className={settStyles.summaryGrid}>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{data.income.length}</div><div className={settStyles.summaryLabel}>Income entries</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{data.expenses.length}</div><div className={settStyles.summaryLabel}>Expenses</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{data.bills.length}</div><div className={settStyles.summaryLabel}>Bills</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{data.goals.length}</div><div className={settStyles.summaryLabel}>Savings goals</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{data.accounts.length}</div><div className={settStyles.summaryLabel}>Accounts</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{data.budgets.length}</div><div className={settStyles.summaryLabel}>Budgets</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{(data.transfers || []).length}</div><div className={settStyles.summaryLabel}>Transfers</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal} style={{ color: 'var(--accent)' }}>{money(savingsTotal)}</div><div className={settStyles.summaryLabel}>Total saved</div></div>
            <div className={settStyles.summaryItem}><div className={settStyles.summaryVal}>{totalTx}</div><div className={settStyles.summaryLabel}>Total transactions</div></div>
          </div>
        </div>
      </details>
    </div>
  )
}
