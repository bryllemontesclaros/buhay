import { useMemo, useState, useEffect, useRef } from 'react'
import ModalShell from '../components/ui/ModalShell'
import { StatusBadge } from '../components/ui/StatusBadge'
import { fsDeleteTransaction, fsDeleteTransfer, fsSetTransactionPaymentStatus, fsUpdateTransaction } from '../lib/firestore'
import {
  getBuhayTransactionLifecycle,
  isTransactionPaid,
  BUHAY_BALANCE_IMPACT,
  BUHAY_TRANSACTION_STATUS,
} from '../lib/finance'
import {
  findPresetByLabel,
  getPresetByKey,
  getPresetGroups,
  getTransactionCategories,
  getTransactionSubcategories,
  sanitizeTransactionCategory,
  sanitizeTransactionSubcategory,
} from '../lib/transactionOptions'
import { createAccountFeedback } from '../lib/appFeedback'
import { formatRecurringDateLabel, isRecurringRecordedOffDueDate } from '../lib/recurrence'
import { displayValue, fmt, formatDisplayDate, getMonthKey, maskMoney, RECUR_OPTIONS, today, validateAmount } from '../lib/utils'
import { getBillingCycleOptions } from '../lib/billingCycles'
import { composerAccountIsLinked, tryBeginTransactionSubmit, endTransactionSubmit } from '../lib/transactionComposerState'
import DetailsModal from '../components/DetailsModal'
import SwipeableCard from '../components/SwipeableCard'
import styles from './Page.module.css'
import hStyles from './History.module.css'

const ALL_CATS = ['All categories', ...new Set([...getTransactionCategories('income'), ...getTransactionCategories('expense')])]
const TYPES = ['All types', 'Income', 'Expense', 'Transfer']

function getTransactionMark(type) {
  if (type === 'transfer') return '↔'
  return type === 'income' ? '+' : '−'
}

export default function History({ user, data, symbol, privacyMode = false, hideHeader = false }) {
  const { confirmApp, confirmDeleteApp, notifyApp } = createAccountFeedback(user?.uid)
  const s = symbol || '₱'
  const [search, setSearch] = useState('')
  const [filterType, setFilterType] = useState('All types')
  const [filterCat, setFilterCat] = useState('All categories')
  const [filterMonth, setFilterMonth] = useState(() => getMonthKey(today()))
  const [sortBy, setSortBy] = useState('date-desc')
  const [showFilters, setShowFilters] = useState(false)
  const [editTx, setEditTx] = useState(null)
  const [editSaving, setEditSaving] = useState(false)
  const editSubmitLockRef = useRef(false)
  const [editForm, setEditForm] = useState({ desc: '', amount: '', cat: '', subcat: '', presetKey: '', accountId: '', paymentStatus: 'paid' })
  const [detailsMode, setDetailsMode] = useState('')

  const hasActiveFilters = filterType !== 'All types' || filterCat !== 'All categories' || Boolean(filterMonth)
  const money = value => displayValue(privacyMode, fmt(value, s), maskMoney(s))

  // Lock background body scroll when edit modal or details modal is active
  useEffect(() => {
    if (editTx || detailsMode) {
      const prevBodyOverflow = document.body.style.overflow
      const prevHtmlOverflow = document.documentElement.style.overflow
      document.body.style.overflow = 'hidden'
      document.documentElement.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = prevBodyOverflow
        document.documentElement.style.overflow = prevHtmlOverflow
      }
    }
  }, [editTx, detailsMode])

  const accountLookup = useMemo(
    () => Object.fromEntries((data.accounts || []).map(account => [account._id, account])),
    [data.accounts],
  )

  const allTx = useMemo(() => {
    const income = (data.income || []).map(tx => ({ ...tx, type: 'income' }))
    const expenses = (data.expenses || []).map(tx => ({ ...tx, type: 'expense' }))
    const transfers = (data.transfers || []).map(tx => ({ ...tx, type: 'transfer' }))
    return [...income, ...expenses, ...transfers]
  }, [data.expenses, data.income, data.transfers])

  const filtered = useMemo(() => {
    let list = allTx
    if (search.trim()) {
      const query = search.toLowerCase()
      list = list.filter(tx => (
        (tx.desc || '').toLowerCase().includes(query)
        || (tx.cat || '').toLowerCase().includes(query)
        || (tx.subcat || '').toLowerCase().includes(query)
      ))
    }
    if (filterType !== 'All types') list = list.filter(tx => tx.type === filterType.toLowerCase())
    if (filterCat !== 'All categories') list = list.filter(tx => tx.cat === filterCat)
    if (filterMonth) list = list.filter(tx => getMonthKey(tx.date) === filterMonth)

    return [...list].sort((a, b) => {
      if (sortBy === 'date-desc') return String(b.date || '').localeCompare(String(a.date || ''))
      if (sortBy === 'date-asc') return String(a.date || '').localeCompare(String(b.date || ''))
      if (sortBy === 'amount-desc') return (b.amount || 0) - (a.amount || 0)
      if (sortBy === 'amount-asc') return (a.amount || 0) - (b.amount || 0)
      return 0
    })
  }, [allTx, filterCat, filterMonth, filterType, search, sortBy])

  const grouped = useMemo(() => {
    const map = {}
    filtered.forEach(tx => {
      const key = tx.date || 'No date'
      if (!map[key]) map[key] = []
      map[key].push(tx)
    })
    return Object.entries(map).sort((a, b) => {
      if (sortBy === 'date-asc') return a[0].localeCompare(b[0])
      return b[0].localeCompare(a[0])
    })
  }, [filtered, sortBy])

  const paidFiltered = useMemo(() => filtered.filter(isTransactionPaid), [filtered])
  const totalIncome = paidFiltered.filter(tx => tx.type === 'income').reduce((sum, tx) => sum + (tx.amount || 0), 0)
  const totalExpense = paidFiltered.filter(tx => tx.type === 'expense').reduce((sum, tx) => sum + (tx.amount || 0), 0)
  const net = totalIncome - totalExpense
  const transactionCountLabel = `${filtered.length} transaction${filtered.length === 1 ? '' : 's'}`
  const unpaidCount = filtered.length - paidFiltered.length
  const flowTotal = totalIncome + totalExpense
  const incomeShare = flowTotal > 0 ? Math.max(8, Math.min(100, Math.round((totalIncome / flowTotal) * 100))) : 0

  function clearFilters() {
    setFilterType('All types')
    setFilterCat('All categories')
    setFilterMonth(getMonthKey(today()))
    setSortBy('date-desc')
  }

  const detailsConfig = useMemo(() => {
    const close = () => setDetailsMode('')
    if (!detailsMode) return { open: false, title: '', subtitle: '', sections: [], close }

    const groupByDate = list => {
      const map = {}
      list.forEach(tx => {
        const key = tx.date || 'No date'
        if (!map[key]) map[key] = []
        map[key].push(tx)
      })
      return Object.entries(map).sort((a, b) => {
        if (sortBy === 'date-asc') return a[0].localeCompare(b[0])
        return b[0].localeCompare(a[0])
      })
    }

    const paidIncome = paidFiltered.filter(tx => tx.type === 'income')
    const paidExpenses = paidFiltered.filter(tx => tx.type === 'expense')
    const unpaid = filtered.filter(tx => !isTransactionPaid(tx))

    if (detailsMode === 'in-view') {
      return {
        open: true,
        title: 'Transactions in view',
        subtitle: unpaid.length
          ? `${filtered.length} total. ${unpaid.length} unpaid show here but do not affect totals.`
          : `${filtered.length} total in this view.`,
        sections: [
          { label: 'In view', list: groupByDate(filtered) },
        ],
        close,
      }
    }

    if (detailsMode === 'income') {
      return {
        open: true,
        title: 'Income details',
        subtitle: `${paidIncome.length} paid income entr${paidIncome.length === 1 ? 'y' : 'ies'} contributing to totals.`,
        sections: [
          { label: 'Paid income', list: groupByDate(paidIncome) },
        ],
        close,
      }
    }

    if (detailsMode === 'expenses') {
      return {
        open: true,
        title: 'Expense details',
        subtitle: `${paidExpenses.length} paid expense entr${paidExpenses.length === 1 ? 'y' : 'ies'} contributing to totals.`,
        sections: [
          { label: 'Paid expenses', list: groupByDate(paidExpenses) },
        ],
        close,
      }
    }

    return {
      open: true,
      title: 'Net breakdown',
      subtitle: `Net is ${net >= 0 ? 'positive' : 'negative'} in this view. Totals below include paid entries only.`,
      sections: [
        { label: 'Paid income', list: groupByDate(paidIncome) },
        { label: 'Paid expenses', list: groupByDate(paidExpenses) },
      ],
      close,
    }
  }, [detailsMode, filtered, net, paidFiltered, sortBy])

  async function handleDelete(tx) {
    if (tx.recurrenceSourceId && tx.recurrenceOccurrenceKey) {
      const scheduledCycleLabel = formatRecurringDateLabel(tx.recurrenceOccurrenceKey)
      const actualDateLabel = formatRecurringDateLabel(tx.date)
      const confirmed = await confirmApp({
        title: `Delete ${tx.desc || 'this recurring entry'}?`,
        message: `This is the real record for the ${scheduledCycleLabel} recurring cycle.${actualDateLabel && actualDateLabel !== scheduledCycleLabel ? ` It was recorded on ${actualDateLabel}.` : ''} That forecast cycle may show again after it is deleted.`,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        tone: 'danger',
      })
      if (!confirmed) return false
    } else if (!(await confirmDeleteApp(tx.desc || 'this transfer'))) return false

    try {
      if (['transfer', 'crypto_buy', 'crypto_sell'].includes(tx.type)) {
        const reversed = await fsDeleteTransfer(user.uid, tx, data.accounts, data.goals)
        notifyApp(reversed === false
          ? { title: 'Transfer already removed', message: 'No additional balance change was made.', tone: 'info' }
          : { title: 'Transfer deleted', message: 'The transfer was removed and balances were reversed.', tone: 'success' })
        return true
      }

      const collection = tx.type === 'income' ? 'income' : 'expenses'
      await fsDeleteTransaction(user.uid, collection, tx, data.accounts)
      notifyApp({ title: 'Transaction deleted', message: `${tx.desc || 'The entry'} was removed and your balance was updated.`, tone: 'success' })
      return true
    } catch (error) {
      console.error(error)
      notifyApp({ title: 'Delete failed', message: error?.message || 'Could not delete this entry. Try again.', tone: 'error' })
      return false
    }
  }

  function closeEdit() {
    if (!editSubmitLockRef.current) setEditTx(null)
  }

  function openEdit(tx) {
    if (editSubmitLockRef.current) return
    const nextCat = sanitizeTransactionCategory(tx.type, tx.cat)
    const matchedPreset =
      getPresetByKey(tx.type, tx.presetKey || '')
      || findPresetByLabel(tx.type, tx.desc || '')
    const nextSubcat = sanitizeTransactionSubcategory(tx.type, nextCat, tx.subcat || matchedPreset?.subcat)
    setEditTx(tx)
    setEditForm({
      desc: tx.desc || '',
      amount: String(tx.amount || ''),
      cat: nextCat,
      subcat: nextSubcat,
      presetKey: matchedPreset && !matchedPreset.isCustom && matchedPreset.cat === nextCat && matchedPreset.subcat === nextSubcat ? matchedPreset.key : '',
      accountId: tx.accountId || '',
      paymentStatus: tx.paymentStatus || 'paid',
      billingCycle: tx.billingCycle || 'auto',
    })
  }

  const editSelectedAccount = (data.accounts || []).find(a => a._id === editForm.accountId) || null
  const isEditCreditCard = editSelectedAccount?.type === 'Credit Card'
  const editBillingCycleOptions = useMemo(() => {
    if (!isEditCreditCard || !editSelectedAccount) return []
    return getBillingCycleOptions(editSelectedAccount, editTx?.date || today(), today(), data.debts || [])
  }, [isEditCreditCard, editSelectedAccount, editTx?.date, data.debts])

  async function handleSaveEdit() {
    if (editSubmitLockRef.current || !editTx) return
    const numericAmount = Number.parseFloat(editForm.amount)
    const error = validateAmount(editForm.amount)
    if (error || !Number.isFinite(numericAmount)) {
      notifyApp({ title: 'Check amount', message: error || 'Amount must be a finite positive number.', tone: 'warning' })
      return
    }
    if (!editForm.desc) {
      notifyApp({ title: 'Description needed', message: 'Add a description before saving this transaction.', tone: 'warning' })
      return
    }
    if (!tryBeginTransactionSubmit(editSubmitLockRef)) return
    setEditSaving(true)
    try {
      const collection = editTx.type === 'income' ? 'income' : 'expenses'
      await fsUpdateTransaction(user.uid, collection, editTx, {
        desc: editForm.desc,
        amount: numericAmount,
        cat: editForm.cat,
        subcat: editForm.subcat,
        presetKey: editForm.presetKey || '',
        accountId: editForm.accountId,
        paymentStatus: editForm.paymentStatus,
        accountBalanceLinked: composerAccountIsLinked(editForm.accountId, editTx),
        ...(isEditCreditCard ? { billingCycle: editForm.billingCycle || 'auto' } : {}),
      }, data.accounts)
      setEditTx(null)
    } catch (error) {
      console.error(error)
      notifyApp({ title: 'Transaction not updated', message: 'Could not save your changes. Check your connection and try again.', tone: 'error' })
    } finally {
      endTransactionSubmit(editSubmitLockRef)
      setEditSaving(false)
    }
  }

  async function handleTogglePaymentStatus(tx) {
    const collection = tx.type === 'income' ? 'income' : 'expenses'
    const nextStatus = isTransactionPaid(tx) ? 'unpaid' : 'paid'
    try {
      await fsSetTransactionPaymentStatus(user.uid, collection, tx, nextStatus, data.accounts)
    } catch {
      notifyApp({
        title: 'Status not updated',
        message: 'Could not update this transaction right now. Try again.',
        tone: 'error',
      })
    }
  }

  const typeColor = { income: 'var(--income-ink)', expense: 'var(--expense, #ef4444)', transfer: 'var(--blue, #3b82f6)' }
  const typeBg = { income: 'var(--income-dim)', expense: 'var(--expense-dim)', transfer: 'var(--border)' }
  const typeSign = { income: '+', expense: '−', transfer: '' }
  const editCats = editTx ? getTransactionCategories(editTx.type) : []
  const editSubcats = editTx ? getTransactionSubcategories(editTx.type, editForm.cat) : []
  const editPresetGroups = editTx ? getPresetGroups(editTx.type) : []
  const editSelectedPreset = editTx ? getPresetByKey(editTx.type, editForm.presetKey) : null

  function clearEditPreset() {
    if (!editTx) return
    const nextCat = 'Other'
    const nextSubcat = sanitizeTransactionSubcategory(editTx.type, nextCat, 'Miscellaneous')
    setEditForm(current => ({ ...current, presetKey: '', cat: nextCat, subcat: nextSubcat }))
  }

  function applyEditPreset(nextPresetKey) {
    if (!editTx) return
    const preset = getPresetByKey(editTx.type, nextPresetKey)
    if (!preset || preset.isCustom) {
      clearEditPreset()
      return
    }
    setEditForm(current => ({
      ...current,
      presetKey: preset.key,
      desc: preset.desc || preset.label,
      cat: preset.cat,
      subcat: preset.subcat,
    }))
  }

  function handleEditCategoryChange(value) {
    if (!editTx) return
    const nextCat = sanitizeTransactionCategory(editTx.type, value)
    const nextSubcat = getTransactionSubcategories(editTx.type, nextCat)[0]
    setEditForm(current => ({ ...current, presetKey: '', cat: nextCat, subcat: nextSubcat }))
  }

  function handleEditSubcategoryChange(value) {
    if (!editTx) return
    const nextSubcat = sanitizeTransactionSubcategory(editTx.type, editForm.cat, value)
    setEditForm(current => ({ ...current, presetKey: '', subcat: nextSubcat }))
  }

  const mainContent = (
    <div className={hStyles.historyPage}>
      {!hideHeader && (
        <div className={hStyles.compactHeader}>
          <div className={hStyles.compactHeaderTop}>
            <h1 className={hStyles.pageTitle}>Activity</h1>
            <span className={hStyles.compactCount}>{transactionCountLabel}</span>
          </div>
          <div className={hStyles.compactSummaryStrip}>
            <button type="button" className={hStyles.compactStatBtn} onClick={() => setDetailsMode('income')}>
              <span className={hStyles.compactStatLabel}>In</span>
              <span className={hStyles.compactStatIn}>{displayValue(privacyMode, `+${fmt(totalIncome, s)}`, `+${maskMoney(s)}`)}</span>
            </button>
            <span className={hStyles.compactDivider}>·</span>
            <button type="button" className={hStyles.compactStatBtn} onClick={() => setDetailsMode('expenses')}>
              <span className={hStyles.compactStatLabel}>Out</span>
              <span className={hStyles.compactStatOut}>{displayValue(privacyMode, `−${fmt(totalExpense, s)}`, `−${maskMoney(s)}`)}</span>
            </button>
            <span className={hStyles.compactDivider}>·</span>
            <button type="button" className={hStyles.compactStatBtn} onClick={() => setDetailsMode('net')}>
              <span className={hStyles.compactStatLabel}>Net</span>
              <span className={net >= 0 ? hStyles.compactStatIn : hStyles.compactStatOut}>
                {displayValue(privacyMode, `${net >= 0 ? '+' : '−'}${fmt(Math.abs(net), s)}`, `${net >= 0 ? '+' : '−'}${maskMoney(s)}`)}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* SEARCH & FILTERS BAR */}
      <div className={hStyles.searchShell}>
        <div className={hStyles.searchRow}>
          <div className={hStyles.searchInputWrap}>
            <span className={hStyles.searchIcon} aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </span>
            <input
              className={hStyles.searchInput}
              aria-label="Search transactions"
              placeholder="Search note, category, or subcategory..."
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
            {search && (
              <button type="button" className={hStyles.clearSearch} aria-label="Clear search" onClick={() => setSearch('')}>
                ✕
              </button>
            )}
          </div>

          <button
            type="button"
            className={`${hStyles.filterBtn} ${hasActiveFilters ? hStyles.filterBtnActive : ''}`}
            aria-expanded={showFilters} aria-controls="history-filters" onClick={() => setShowFilters(value => !value)}
          >
            {hasActiveFilters ? '⚙️ Filters (Active)' : '⚙️ Filters'}
          </button>
        </div>

        {/* TYPE PILLS */}
        <div className={hStyles.typePillsRow}>
          {TYPES.map(t => {
            const isActive = filterType === t
            return (
              <button
                key={t}
                type="button"
                className={`${hStyles.typePill} ${isActive ? hStyles.typePillActive : ''}`}
                aria-pressed={isActive} onClick={() => setFilterType(isActive && t !== 'All types' ? 'All types' : t)}
              >
                {t}
              </button>
            )
          })}
        </div>

        {/* EXPANDABLE FILTER DRAWER */}
        {showFilters && (
          <div className={hStyles.filterPanel} id="history-filters">
            <div className={hStyles.filterGrid}>
              <div className={hStyles.filterGroup}>
                <label htmlFor="history-category-filter">Category</label>
                <select id="history-category-filter" value={filterCat} onChange={event => setFilterCat(event.target.value)}>
                  {ALL_CATS.map(cat => <option key={cat}>{cat}</option>)}
                </select>
              </div>
              <div className={hStyles.filterGroup}>
                <label htmlFor="history-month-filter">Month</label>
                <input id="history-month-filter"
                  type="month"
                  value={filterMonth}
                  onChange={event => setFilterMonth(event.target.value || getMonthKey(today()))}
                />
              </div>
              <div className={hStyles.filterGroup}>
                <label htmlFor="history-sort-filter">Sort by</label>
                <select id="history-sort-filter" value={sortBy} onChange={event => setSortBy(event.target.value)}>
                  <option value="date-desc">Newest first</option>
                  <option value="date-asc">Oldest first</option>
                  <option value="amount-desc">Highest amount</option>
                  <option value="amount-asc">Lowest amount</option>
                </select>
              </div>
            </div>
            {hasActiveFilters && (
              <button type="button" className={hStyles.clearFiltersBtn} onClick={clearFilters}>
                Reset all filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* TRANSACTION LIST */}
      {!filtered.length ? (
        <div className={hStyles.emptyCard}>
          <div className={hStyles.emptyIcon}>📜</div>
          <div className={hStyles.emptyTitle}>
            {hasActiveFilters || search ? 'No entries match this view' : 'No transactions yet'}
          </div>
          <div className={hStyles.emptyBody}>
            {hasActiveFilters || search
              ? 'Clear your filters or adjust the search keyword to view other records.'
              : 'Record income or expenses using QuickAdd to populate your ledger.'}
          </div>
          {(hasActiveFilters || search) && (
            <button
              type="button"
              className={hStyles.clearFiltersBtn}
              onClick={() => { clearFilters(); setSearch('') }}
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        grouped.map(([date, txs]) => {
          const paidTxs = txs.filter(isTransactionPaid)
          const dayIncome = paidTxs.filter(tx => tx.type === 'income').reduce((sum, tx) => sum + (tx.amount || 0), 0)
          const dayExpense = paidTxs.filter(tx => tx.type === 'expense').reduce((sum, tx) => sum + (tx.amount || 0), 0)
          const dayNet = dayIncome - dayExpense

          return (
            <div key={date} className={hStyles.dateGroup}>
              {/* DATE HEADER */}
              <div className={hStyles.dateHeader}>
                <div className={hStyles.dateHeaderLeft}>
                  <span className={hStyles.dateLabel}>{formatDisplayDate(date)}</span>
                  <span className={hStyles.dateCountBadge}>{txs.length}</span>
                </div>
                <span
                  className={hStyles.dateSummary}
                  style={{
                    color: dayNet > 0 ? 'var(--income-ink)' : dayNet < 0 ? 'var(--expense, #ef4444)' : 'var(--text3)',
                  }}
                >
                  {displayValue(
                    privacyMode,
                    `${dayNet < 0 ? '−' : dayNet > 0 ? '+' : ''}${fmt(Math.abs(dayNet), s)}`,
                    maskMoney(s)
                  )}
                </span>
              </div>

              {/* DATE CARD */}
              <div className={hStyles.dateGroupCard}>
                {(txs || []).filter(Boolean).map((tx, index) => {
                  const isPaid = isTransactionPaid(tx)
                  const mark = getTransactionMark(tx.type)
                  const acc = tx.accountId ? accountLookup[tx.accountId] : null

                  return (
                    <SwipeableCard
                      key={tx._id + index}
                      onSwipeRight={tx.type !== 'transfer' ? () => handleTogglePaymentStatus(tx) : () => openEdit(tx)}
                      rightLabel={tx.type !== 'transfer' ? (isPaid ? 'Unpaid' : 'Paid') : 'Edit'}
                      rightIcon={tx.type !== 'transfer' ? (isPaid ? '↺' : '✓') : '✎'}
                      rightTone={isPaid ? 'amber' : 'success'}
                      onSwipeLeft={() => handleDelete(tx)}
                      leftLabel="Delete"
                      leftIcon="✕"
                      leftTone="danger"
                      onDoubleTap={() => openEdit(tx)}
                    >
                      <div
                        className={`${hStyles.txRow} ${isPaid ? '' : hStyles.txRowUnpaid}`}
                      >
                        <button type="button" className={hStyles.txEditTarget} onClick={() => openEdit(tx)} aria-label={`Edit ${tx.desc || tx.cat || 'transaction'}`}>
                        {/* 1. Leading Icon */}
                        <span
                          className={hStyles.txIcon}
                          style={{
                            background: typeBg[tx.type] || 'var(--surface2)',
                            color: typeColor[tx.type] || 'var(--text)',
                          }}
                        >
                          {mark}
                        </span>

                        {/* 2. Middle Details */}
                        <span className={hStyles.txInfo}>
                          <span className={hStyles.txTitleRow}>
                            <span className={hStyles.txDesc}>
                              {tx.desc || tx.cat || 'Transaction'}
                            </span>
                            {tx.recur && <span className={hStyles.txRecurPill} title={`Recurring ${tx.recur}`}>↻</span>}
                          </span>

                          <span className={hStyles.txMetaRow}>
                            <span className={hStyles.txCat}>
                              {tx.type === 'transfer'
                                ? `${tx.fromGoalName || tx.fromAccountName || 'Account'} → ${tx.toGoalName || tx.toAccountName || 'Account'}`
                                : [tx.cat, tx.subcat].filter(Boolean).join(' · ')}
                            </span>
                            {acc && (
                              <span className={hStyles.txAccountPill}>
                                {acc.name}
                              </span>
                            )}
                          </span>
                        </span>

                        </button>
                        {/* 3. Trailing Amount & Status */}
                        <div className={hStyles.txRight}>
                          <div
                            className={hStyles.txAmount}
                            style={{ color: typeColor[tx.type] || 'var(--text)' }}
                          >
                            {displayValue(
                              privacyMode,
                              `${tx.type === 'expense' ? '−' : tx.type === 'income' ? '+' : ''}${fmt(tx.amount, s)}`,
                              `${tx.type === 'expense' ? '−' : tx.type === 'income' ? '+' : ''}${maskMoney(s)}`
                            )}
                          </div>

                          <div className={hStyles.txStatusRow}>
                            {tx.type !== 'transfer' && (
                              <StatusBadge
                                tone={isPaid ? 'paid' : 'unpaid'}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleTogglePaymentStatus(tx)
                                }}
                                aria-label={`Mark ${tx.desc || tx.cat || 'transaction'} as ${isPaid ? 'unpaid' : 'paid'}`}
                              >
                                {isPaid ? 'Paid' : 'Unpaid'}
                              </StatusBadge>
                            )}
                          </div>
                          <button type="button" className={hStyles.txDeleteAction} onClick={() => handleDelete(tx)} aria-label={`Delete ${tx.desc || tx.cat || 'transaction'}`}>Delete</button>
                        </div>
                      </div>
                    </SwipeableCard>
                  )
                })}
              </div>
            </div>
          )
        })
      )}

      {/* EDIT TRANSACTION MODAL */}
      <ModalShell
        isOpen={!!editTx}
        onClose={closeEdit}
        closeOnEscape={!editSaving}
        closeOnBackdrop={!editSaving}
        title="Edit Transaction"
        overlayClassName={hStyles.modalOverlay}
        className={hStyles.modal}
      >
        {({ titleId }) => (<>
          <div className={hStyles.modalHeader}>
            <div>
              <div className={hStyles.modalEyebrow}>Record Details</div>
              <div id={titleId} className={hStyles.modalTitle}>Edit Transaction</div>
            </div>
            <button type="button" aria-label="Close edit transaction" onClick={closeEdit} disabled={editSaving} className={hStyles.modalClose}>✕</button>
          </div>

            <div className={hStyles.modalBody}>
              <div className={styles.formGroup}>
                <label className={hStyles.fieldLabel} htmlFor="history-edit-description">Description</label>
                <input id="history-edit-description"
                  className={hStyles.fieldInput}
                  value={editForm.desc}
                  disabled={editSaving}
                  onChange={e => setEditForm(f => ({ ...f, desc: e.target.value }))}
                  placeholder="Note or merchant"
                  autoFocus
                />
              </div>

              <div className={styles.formRowTwoCol}>
                <div className={styles.formGroup}>
                  <label className={hStyles.fieldLabel} htmlFor="history-edit-amount">Amount ({s})</label>
                  <input id="history-edit-amount"
                    type="number"
                    step="any"
                    min="0"
                    className={hStyles.fieldInputBig}
                    value={editForm.amount}
                    disabled={editSaving}
                    onChange={e => setEditForm(f => ({ ...f, amount: e.target.value }))}
                  />
                </div>

                <div className={styles.formGroup}>
                  <label className={hStyles.fieldLabel} htmlFor="history-edit-payment-status">Payment Status</label>
                  <select id="history-edit-payment-status"
                    className={hStyles.fieldInput}
                    value={editForm.paymentStatus}
                    disabled={editSaving}
                    onChange={e => setEditForm(f => ({ ...f, paymentStatus: e.target.value }))}
                  >
                    <option value="paid">Paid ✓</option>
                    <option value="unpaid">Unpaid ⏳</option>
                  </select>
                </div>
              </div>

              <div className={styles.formRowTwoCol}>
                <div className={styles.formGroup}>
                  <label className={hStyles.fieldLabel} htmlFor="history-edit-category">Category</label>
                  <select id="history-edit-category"
                    className={hStyles.fieldInput}
                    value={editForm.cat}
                    disabled={editSaving}
                    onChange={e => handleEditCategoryChange(e.target.value)}
                  >
                    {editCats.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div className={styles.formGroup}>
                  <label className={hStyles.fieldLabel} htmlFor="history-edit-subcategory">Subcategory</label>
                  <select id="history-edit-subcategory"
                    className={hStyles.fieldInput}
                    value={editForm.subcat}
                    disabled={editSaving}
                    onChange={e => handleEditSubcategoryChange(e.target.value)}
                  >
                    {editSubcats.map(sub => (
                      <option key={sub} value={sub}>{sub}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className={styles.formGroup}>
                <label className={hStyles.fieldLabel} htmlFor="history-edit-account">Account</label>
                <select id="history-edit-account"
                  className={hStyles.fieldInput}
                  value={editForm.accountId}
                  disabled={editSaving}
                  onChange={e => setEditForm(f => ({ ...f, accountId: e.target.value }))}
                >
                  <option value="">No account (Virtual ledger only)</option>
                  {(data.accounts || []).map(acc => (
                    <option key={acc._id} value={acc._id}>
                      {acc.name} ({acc.type})
                    </option>
                  ))}
                </select>
              </div>

              {isEditCreditCard && editBillingCycleOptions.length > 0 && (
                <div className={styles.formGroup}>
                  <label className={hStyles.fieldLabel} htmlFor="history-edit-billing">💳 Billing Statement</label>
                  <select id="history-edit-billing"
                    className={hStyles.fieldInput}
                    value={editForm.billingCycle || 'auto'}
                    disabled={editSaving}
                    onChange={e => setEditForm(f => ({ ...f, billingCycle: e.target.value }))}
                  >
                    {editBillingCycleOptions.map(opt => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className={hStyles.modalActions}>
                <button
                  type="button"
                  className={hStyles.btnDeleteModal}
                  disabled={editSaving}
                  onClick={async () => {
                    if (editSubmitLockRef.current) return
                    const deleted = await handleDelete(editTx)
                    if (deleted) setEditTx(null)
                  }}
                >
                  🗑 Delete transaction
                </button>
                <button
                  type="button"
                  className={hStyles.btnSaveModal}
                  onClick={handleSaveEdit}
                  disabled={editSaving}
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
        </>)}
      </ModalShell>

      {/* DETAILS MODAL */}
      <DetailsModal
        open={detailsConfig.open}
        title={detailsConfig.title}
        subtitle={detailsConfig.subtitle}
        sections={detailsConfig.sections}
        onClose={detailsConfig.close}
        symbol={s}
        privacyMode={privacyMode}
        accountLookup={accountLookup}
      />
    </div>
  )

  return hideHeader ? mainContent : <div className={styles.page}>{mainContent}</div>
}
