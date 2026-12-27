import { useEffect, useMemo, useRef, useState, Fragment } from 'react'
import { indexCalendarEvents, describeCalendarDay, compactCalendarAmount } from '../lib/calendarDisplay.js'
import { DayTxRow } from '../components/ui/DayTxRow'
import { TransactionComposer } from '../components/ui/TransactionComposer'
import {
  getBalanceAtDate,
  getBalanceOverrides,
  getCalendarCashBalance,
  getMonthForecast,
  getMonthStartBalance,
  getBuhayTransactionLifecycle,
  getBuhayTotalAssets,
  getBuhayTotalDebts,
  hasDailyBalanceOverride,
  isTransactionPaid,
  BUHAY_BALANCE_IMPACT,
  BUHAY_TRANSACTION_STATUS,
} from '../lib/finance'
import { fsAddTransaction, fsClearDailyBalanceOverrideAudited, fsClearMonthStartBalance, fsDeleteTransaction, fsDeleteTransfer, fsSetDailyBalanceOverrideAudited, fsSetTransactionPaymentStatus, fsUpdate, fsUpdateTransaction, fsTransferAccounts, fsUpdateSavingsGoal } from '../lib/firestore'
import { applyBalanceOverridesToForecast, getTransactionImpact } from '../lib/forecast'
import { createAccountFeedback } from '../lib/appFeedback'
import { calendarDecisionPresentation } from '../lib/calendarDecisionPresentation'
import {
  formatRecurringDateLabel,
  getRecurringActionKey,
  getRecurringOccurrenceKey,
  isRecurringCycleSettled,
} from '../lib/recurrence'
import {
  findPresetByLabel,
  getDefaultTransactionDraft,
  getPresetByKey,
  getPresetGroups,
  getQuickItems,
  getSuggestedDescription,
  getTransactionCategories,
  getTransactionSubcategories,
  sanitizeTransactionCategory,
  sanitizeTransactionSubcategory,
} from '../lib/transactionOptions'
import { fmt, formatDisplayDate, normalizeDate, RECUR_OPTIONS, today, playTick } from '../lib/utils'
import { getBillOccurrencesForMonth, getBillPeriodInfo, isBillPaidForPeriod, getVirtualBills, isUnpaidBillBackedExpense } from '../lib/bills'
import { getBillingCycleOptions, getCreditCardCycleDetails, parseDayOfMonth } from '../lib/billingCycles'
import { adaptLegacyFinanceData } from '../lib/ledgerAdapter'
import { getProjectedLedgerForMonth } from '../lib/projectedLedger'
import { createPortal, flushSync } from 'react-dom'
import styles from './Page.module.css'
import calStyles from './Calendar.module.css'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import ModalShell from '../components/ui/ModalShell'
import { useManagedModal, hasActiveManagedModal } from '../lib/modalStack.jsx'
import { triggerHaptic, playHapticTick } from '../lib/gestures'
import { createOfflineTransactionId } from '../lib/offlineQueue'
import { initializeComposerAccountId, resolveComposerAccountId, composerAccountIsLinked, getComposerSubmitId, tryBeginTransactionSubmit, endTransactionSubmit, getComposerAccountError } from '../lib/transactionComposerState'

function normalizeAmountInput(value) {
  const cleaned = value.replace(/[^\d.]/g, '')
  if (!cleaned) return ''

  const parts = cleaned.split('.')
  const integerPart = (parts[0] || '0').replace(/^0+(?=\d)/, '') || '0'
  const decimalPart = parts.slice(1).join('').slice(0, 2)

  if (parts.length > 1 || cleaned.endsWith('.')) return `${integerPart}.${decimalPart}`
  return integerPart
}

function formatRoundedBalance(value, symbol = '') {
  const numericValue = Number(value) || 0
  const rounded = new Intl.NumberFormat('en-PH', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.abs(numericValue))

  return `${numericValue < 0 ? '−' : ''}${symbol}${rounded}`
}

function formatFullCellBalance(value, symbol = '₱') {
  const numericValue = Number(value) || 0
  const absoluteValue = Math.abs(numericValue)
  const sign = numericValue < 0 ? '−' : ''
  const formatted = Math.round(absoluteValue).toLocaleString('en-US')
  return `${sign}${symbol}${formatted}`
}

function getEmptyForm(type = 'income', defaultAccountId) {
  return { ...getDefaultTransactionDraft(type), accountId: defaultAccountId, paymentStatus: 'paid', billingCycle: 'auto' }
}

function getLegacyMonthStartKeyForDate(dateKey, monthStartBalances = {}) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return ''
  const nextDay = new Date(`${dateKey}T00:00:00`)
  nextDay.setDate(nextDay.getDate() + 1)
  if (nextDay.getDate() !== 1) return ''
  const candidate = `${nextDay.getFullYear()}-${String(nextDay.getMonth() + 1).padStart(2, '0')}`
  return Object.prototype.hasOwnProperty.call(monthStartBalances, candidate) ? candidate : ''
}

function hasLoggedRecurringCycle(entries = [], tx = {}) {
  return isRecurringCycleSettled(entries, tx)
}

export default function Calendar({ user, data, profile = {}, symbol, privacyMode = false, onTogglePrivacy = () => {}, onSelectedDateChange, onPayBill }) {
  const { confirmApp, notifyApp } = createAccountFeedback(user?.uid)
  const [debtPaymentDraft, setDebtPaymentDraft] = useState(null)
  const [debtPaymentSaving, setDebtPaymentSaving] = useState(false)
  const debtPaymentLock = useRef(false)
  const debtPaymentAttempt = useRef(null)

  const s = symbol || '₱'
  const now = new Date()
  const currentYear = now.getFullYear()
  const currentMonth = now.getMonth()
  const currentDay = now.getDate()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())
  const [selected, setSelected] = useState(null)
  const defaultAccountId = data?.accounts?.[0]?._id
  const [showModal, setShowModal] = useState(false)
  const [modalType, setModalType] = useState('income')
  const [editTx, setEditTx] = useState(null)
  const [form, setForm] = useState(() => getEmptyForm('income', defaultAccountId))
  const resolvedFormAccountId = resolveComposerAccountId(form.accountId, defaultAccountId)
  const formAccountIsLinked = composerAccountIsLinked(resolvedFormAccountId, editTx)
  const [showPresetBrowser, setShowPresetBrowser] = useState(false)
  const [descTouched, setDescTouched] = useState(false)
  const [formError, setFormError] = useState('')
  const [formSaving, setFormSaving] = useState(false)
  const [editGoalId, setEditGoalId] = useState(null)
  const [goalInput, setGoalInput] = useState('')
  const [entryFeedback, setEntryFeedback] = useState(null)
  const [pendingComposerAction, setPendingComposerAction] = useState(null)
  const [pendingRecurringActions, setPendingRecurringActions] = useState({})
  const [recurringDateTarget, setRecurringDateTarget] = useState(null)
  const [recurringDateDraft, setRecurringDateDraft] = useState(today())
  const [recurringDateSaving, setRecurringDateSaving] = useState(false)
  const [editingDayBalance, setEditingDayBalance] = useState(false)
  const [dayBalanceDraft, setDayBalanceDraft] = useState('')
  const [dayBalanceSaving, setDayBalanceSaving] = useState(false)
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' ? window.innerWidth <= 768 : false)
  const [calendarViewMode, setCalendarViewMode] = useState('cash')
  const [calendarLayout, setCalendarLayout] = useState('grid')
  const [scheduleScope, setScheduleScope] = useState('upcoming')
  const [scheduleCategory, setScheduleCategory] = useState('all')

  const totalDebts = useMemo(() => getBuhayTotalDebts(data?.accounts, data?.debts), [data?.accounts, data?.debts])
  const totalCryptoAssets = useMemo(() => {
    const holdings = Array.isArray(data?.portfolioHoldings) ? data.portfolioHoldings : []
    return getBuhayTotalAssets([], holdings, profile?.cryptoPrices, [], profile?.cryptoForexRate)
  }, [data?.portfolioHoldings, profile?.cryptoPrices, profile?.cryptoForexRate])

  const navLock = useRef(false)
  const submitLockRef = useRef(false)
  const submitAttemptRef = useRef(null)
  const feedbackTimerRef = useRef(null)
  const selectedDayRef = useRef(null)
  const selectedDayReturnFocusRef = useRef(null)
  const transactionModalRef = useRef(null)
  const recurringDateModalRef = useRef(null)
  const transactionReturnFocusRef = useRef(null)
  const recurringReturnFocusRef = useRef(null)
  const amountInputRef = useRef(null)
  const focusProxyRef = useRef(null)
  const dayBalanceInputRef = useRef(null)

  const todayStr = today()
  const accountLookup = useMemo(
    () => Object.fromEntries((data.accounts || []).map(account => [account._id, account])),
    [data.accounts],
  )
  const label = new Date(year, month).toLocaleString('default', { month: 'long', year: 'numeric' })
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const prevDays = new Date(year, month, 0).getDate()
  const totalCalendarCells = 42
  const trailingDayCount = Math.max(0, totalCalendarCells - (firstDay + daysInMonth))
  const dailyBalanceOverrides = profile?.dailyBalanceOverrides && typeof profile.dailyBalanceOverrides === 'object' && !Array.isArray(profile.dailyBalanceOverrides)
    ? profile.dailyBalanceOverrides
    : {}
  const monthStartBalances = profile?.monthStartBalances && typeof profile.monthStartBalances === 'object' && !Array.isArray(profile.monthStartBalances)
    ? profile.monthStartBalances
    : {}
  const balanceOverrides = useMemo(
    () => getBalanceOverrides(dailyBalanceOverrides, monthStartBalances),
    [dailyBalanceOverrides, monthStartBalances],
  )
  // The Accounts view is the source of truth for today's cash position. Keep
  // old manual pins available for historical and future planning, but never
  // let a stale current-day pin override the live account total.
  const effectiveBalanceOverrides = useMemo(() => {
    const next = { ...balanceOverrides }
    delete next[todayStr]
    return next
  }, [balanceOverrides, todayStr])
  const balanceOverrideLog = Array.isArray(data.balanceOverrideLog) ? data.balanceOverrideLog : []
  const latestOverrideEvent = useMemo(() => {
    if (!selected || selected === todayStr) return null
    return balanceOverrideLog
      .filter(event => event?.dateKey === selected && event?.scope === 'buhay-closing-balance')
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0] || null
  }, [balanceOverrideLog, selected])

  const accountList = useMemo(() => (Array.isArray(data?.accounts) ? data.accounts : []), [data?.accounts])
  const missingComposerAccountError = getComposerAccountError(resolvedFormAccountId, accountList)
  // Preserve a removed account's selection in the controlled select so the
  // user can explicitly select the ledger-only option (even with no accounts).
  const composerAccountList = missingComposerAccountError
    ? [...accountList, { _id: resolvedFormAccountId, name: 'Account no longer available', type: 'Select another account' }]
    : accountList
  const incomeList = useMemo(() => (Array.isArray(data?.income) ? data.income : []), [data?.income])
  const expenseList = useMemo(() => (Array.isArray(data?.expenses) ? data.expenses : []), [data?.expenses])
  const transferList = useMemo(() => (Array.isArray(data?.transfers) ? data.transfers : []), [data?.transfers])
  const goalsList = useMemo(() => (Array.isArray(data?.goals) ? data.goals : []), [data?.goals])
  const calendarBills = useMemo(() => {
    const persistedBills = Array.isArray(data?.bills) ? data.bills : []
    const virtualBills = getVirtualBills({ ...data, bills: persistedBills })
    const seen = new Set(persistedBills.map(bill => bill?._id).filter(Boolean))
    return [...persistedBills, ...virtualBills.filter(bill => bill?._id && !seen.has(bill._id))]
  }, [data])

  const ledgerInput = useMemo(() => adaptLegacyFinanceData(data), [data])
  const ledger = useMemo(
    () => getProjectedLedgerForMonth(ledgerInput, year, month, {
      anchorDate: todayStr,
      startingBalance: getMonthStartBalance(accountList, transferList, incomeList, expenseList, year, month, effectiveBalanceOverrides),
    }),
    [ledgerInput, year, month, todayStr, accountList, transferList, incomeList, expenseList, effectiveBalanceOverrides],
  )
  const ledgerIncome = useMemo(() => ledger.entries.filter(tx => tx.type === 'income'), [ledger.entries])
  const ledgerExpenses = useMemo(() => ledger.entries.filter(tx => tx.type === 'expense'), [ledger.entries])
  const ledgerTransfers = useMemo(() => ledger.entries.filter(tx => tx.type === 'transfer'), [ledger.entries])
  const actualIncome = useMemo(() => ledgerIncome.filter(tx => !tx.isProjected), [ledgerIncome])
  const actualExpenses = useMemo(
    () => ledgerExpenses.filter(tx => !tx.isProjected && !isUnpaidBillBackedExpense(tx, calendarBills)),
    [ledgerExpenses, calendarBills],
  )
  const projectedIncome = useMemo(() => ledgerIncome.filter(tx => tx.isProjected), [ledgerIncome])
  const projectedExpenses = useMemo(() => ledgerExpenses.filter(tx => tx.isProjected), [ledgerExpenses])
  const allIncome = useMemo(() => [...actualIncome, ...projectedIncome], [actualIncome, projectedIncome])
  const allExpenses = useMemo(() => [...actualExpenses, ...projectedExpenses], [actualExpenses, projectedExpenses])
  const allTransfers = useMemo(() => ledgerTransfers, [ledgerTransfers])
  const dayEvents = useMemo(() => indexCalendarEvents(allIncome, allExpenses, allTransfers, normalizeDate), [allIncome, allExpenses, allTransfers])

  const monthSummaryTotals = useMemo(() => {
    const totalInc = (allIncome || []).reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0)
    const totalExp = (allExpenses || []).reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0)
    return { totalInc, totalExp, net: totalInc - totalExp }
  }, [allIncome, allExpenses])

  const legacyForecastMap = useMemo(
    () => getMonthForecast(accountList, transferList, incomeList, expenseList, projectedIncome, projectedExpenses, year, month, effectiveBalanceOverrides),
    [accountList, transferList, incomeList, expenseList, projectedIncome, projectedExpenses, year, month, effectiveBalanceOverrides],
  )
  const forecastMap = useMemo(() => {
    const nextForecast = Object.fromEntries(Object.entries(ledger.daily).map(([date, day]) => [date, {
      ...day,
      runningBalance: date < todayStr ? (legacyForecastMap[date]?.runningBalance ?? day.closingBalance) : day.closingBalance,
      expense: day.expenses,
      net: day.netCashflow,
        status: legacyForecastMap[date]?.status || 'neutral',
      }]))

    // Account balances already include every paid transaction through today.
    // Replaying today's actual entries from an older month opening balance
    // would count them twice, so rebase today and future dates on live cash.
    if (nextForecast[todayStr]) {
      let runningBalance = getBalanceAtDate(accountList, transferList, incomeList, expenseList, todayStr)
      const sortedDates = Object.keys(nextForecast).sort()
      sortedDates.forEach(date => {
        if (date === todayStr) {
          nextForecast[date].runningBalance = runningBalance
          return
        }
        if (date > todayStr) {
          runningBalance += ledger.daily[date]?.netCashflow || 0
          nextForecast[date].runningBalance = runningBalance
        }
      })
    }

    return applyBalanceOverridesToForecast(nextForecast, year, month, effectiveBalanceOverrides, ledger.summary.openingBalance)
  }, [accountList, expenseList, incomeList, ledger.daily, ledger.summary.openingBalance, legacyForecastMap, todayStr, transferList, year, month, effectiveBalanceOverrides])

  const unpaidBillsByDateKey = useMemo(() => {
    const map = {}
    if (!calendarBills.length) return map
    calendarBills.forEach(bill => {
      const dates = getBillOccurrencesForMonth(bill, year, month)
      dates.forEach(date => {
        const paid = isBillPaidForPeriod(bill, date)
        // Recurring bills are automatic scheduled expenses. They belong in
        // the forecast ledger, not in the manual unpaid-payment queue.
        if (!paid && !bill.freq) {
          if (!map[date]) {
            map[date] = []
          }
          map[date].push(bill)
        }
      })
    })
    return map
  }, [calendarBills, year, month])

  const dueDebtsByDateKey = useMemo(() => {
    const map = {}
    if (!data?.debts || !Array.isArray(data.debts)) return map
    
    const currentMonthKey = `${year}-${String(month + 1).padStart(2, '0')}`
    const explicitBillAccountIds = new Set((data?.bills || []).map(b => b.accountId).filter(Boolean))
    const todayStr = today()

    data.debts.forEach(debt => {
      if (debt.paidPeriods && debt.paidPeriods[currentMonthKey]) return
      if (debt.accountId && explicitBillAccountIds.has(debt.accountId)) return

      const dayStr = String(debt.dueDate || '').trim()
      if (!dayStr) return
      const day = parseInt(dayStr, 10)
      if (isNaN(day) || day < 1 || day > 31) return
      
      let currentBalance = Number(debt.balance) || 0
      if (debt.accountId && Array.isArray(data.accounts)) {
        const linkedAccount = data.accounts.find(a => a._id === debt.accountId)
        if (linkedAccount) {
          currentBalance = Math.abs(Number(linkedAccount.balance) || 0)
        }
      }

      const lastDayOfMonth = new Date(year, month + 1, 0).getDate()
      const effectiveDay = Math.min(day, lastDayOfMonth)
      const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(effectiveDay).padStart(2, '0')}`
      
      if (debt.startDate) {
        const startKey = normalizeDate(debt.startDate)
        if (startKey && dateKey < startKey) return
      }

      // Check if debt has statement cut-off date (Credit Card Cycle)
      const statementDay = parseDayOfMonth(debt.statementDate)
      const dueDay = parseDayOfMonth(debt.dueDate)
      let balanceForDue = currentBalance

      if (debt.type === 'Credit Card' || (statementDay && dueDay)) {
        const cycle = getCreditCardCycleDetails(
          { ...debt, balance: currentBalance },
          data?.expenses || [],
          data?.transfers || [],
          dateKey
        )
        // If this due date has passed and that cycle was already paid:
        if (dateKey < todayStr && cycle.isPaid) {
          return // Settled / Paid! Do not resurrect with post-cutoff swipes
        }
        balanceForDue = cycle.billedAmount
        if (balanceForDue <= 0 && (cycle.isPaid || dateKey <= todayStr)) {
          return // Paid!
        }
      }

      if (!map[dateKey]) map[dateKey] = []
      map[dateKey].push({ ...debt, balance: balanceForDue })
    })
    return map
  }, [data?.debts, data?.accounts, data?.bills, data?.expenses, data?.transfers, year, month])

  const statementDebtsByDateKey = useMemo(() => {
    const map = {}
    if (!data?.debts || !Array.isArray(data.debts)) return map

    const currentMonthKey = `${year}-${String(month + 1).padStart(2, '0')}`

    data.debts.forEach(debt => {
      if (debt.paidPeriods && debt.paidPeriods[currentMonthKey]) return

      const dayStr = String(debt.statementDate || '').trim()
      if (!dayStr) return
      const day = parseInt(dayStr, 10)
      if (isNaN(day) || day < 1 || day > 31) return
      
      let currentBalance = Number(debt.balance) || 0
      if (debt.accountId && Array.isArray(data.accounts)) {
        const linkedAccount = data.accounts.find(a => a._id === debt.accountId)
        if (linkedAccount) {
          currentBalance = Math.abs(Number(linkedAccount.balance) || 0)
        }
      }

      const lastDayOfMonth = new Date(year, month + 1, 0).getDate()
      const effectiveDay = Math.min(day, lastDayOfMonth)
      const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(effectiveDay).padStart(2, '0')}`
      
      const statementDay = parseDayOfMonth(debt.statementDate)
      const dueDay = parseDayOfMonth(debt.dueDate)
      let stmtBalance = currentBalance

      if (debt.type === 'Credit Card' || (statementDay && dueDay)) {
        const cycle = getCreditCardCycleDetails(
          { ...debt, balance: currentBalance },
          data?.expenses || [],
          data?.transfers || [],
          dateKey
        )
        stmtBalance = cycle.billedAmount || cycle.totalBalance || currentBalance
      }

      if (!map[dateKey]) map[dateKey] = []
      map[dateKey].push({ ...debt, balance: stmtBalance })
    })
    return map
  }, [data?.debts, data?.accounts, data?.expenses, data?.transfers, year, month])

  const dailyVolumes = useMemo(() => {
    const map = {}
    let maxInc = 0
    let maxExp = 0
    
    allIncome.forEach(tx => {
      const ds = normalizeDate(tx.date)
      if (!ds) return
      if (!map[ds]) map[ds] = { income: 0, expense: 0 }
      map[ds].income += Number(tx.amount) || 0
    })
    
    allExpenses.forEach(tx => {
      const ds = normalizeDate(tx.date)
      if (!ds) return
      if (!map[ds]) map[ds] = { income: 0, expense: 0 }
      map[ds].expense += Number(tx.amount) || 0
    })
    
    Object.values(map).forEach(v => {
      if (v.income > maxInc) maxInc = v.income
      if (v.expense > maxExp) maxExp = v.expense
    })
    
    return { map, maxInc: maxInc || 1, maxExp: maxExp || 1 }
  }, [allIncome, allExpenses])

  const isIncome = modalType === 'income'
  const cats = getTransactionCategories(modalType)
  const quickPresets = getQuickItems(modalType)
  const presetGroups = getPresetGroups(modalType)
  const subcats = getTransactionSubcategories(modalType, form.cat)
  const selectedPreset = getPresetByKey(modalType, form.presetKey)
  const visibleQuickPresets = useMemo(() => {
    const limited = quickPresets.slice(0, 6)
    if (!selectedPreset || selectedPreset.isCustom || limited.some(item => item.key === selectedPreset.key)) return limited
    return [...limited.slice(0, 5), selectedPreset]
  }, [quickPresets, selectedPreset])
  const money = value => (privacyMode ? 'Hidden' : fmt(value, s))
  const balanceMoney = value => (privacyMode ? 'Hidden' : formatRoundedBalance(value, s))
  const formatBalanceDate = value => {
    if (!value) return ''
    const parsed = new Date(`${value}T00:00:00`)
    if (Number.isNaN(parsed.getTime())) return value
    return parsed.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
  }
  const formatDayPanelEyebrow = value => {
    if (!value) return ''
    const parsed = new Date(`${value}T00:00:00`)
    if (Number.isNaN(parsed.getTime())) return ''
    return parsed.toLocaleDateString('en-PH', { weekday: 'long' })
  }
  const formatCellBalance = value => {
    if (privacyMode) return ''
    return formatFullCellBalance(value, s)
  }

  function bumpMonth(direction) {
    if (navLock.current) return
    navLock.current = true
    setSelected(null)
    setEditingDayBalance(false)
    setDayBalanceDraft('')
    if (direction < 0) {
      if (month === 0) {
        setMonth(11)
        setYear(current => current - 1)
      } else {
        setMonth(current => current - 1)
      }
    } else if (month === 11) {
      setMonth(0)
      setYear(current => current + 1)
    } else {
      setMonth(current => current + 1)
    }

    window.setTimeout(() => {
      navLock.current = false
    }, 240)
  }

  function prev() {
    playTick()
    bumpMonth(-1)
  }

  function next() {
    playTick()
    bumpMonth(1)
  }

  function handleJumpToDate(event) {
    playTick()
    const nextDateKey = normalizeDate(event.target.value)
    if (!nextDateKey) return
    const nextDate = new Date(`${nextDateKey}T00:00:00`)
    if (Number.isNaN(nextDate.getTime())) return
    setYear(nextDate.getFullYear())
    setMonth(nextDate.getMonth())
    setSelected(nextDateKey)
    setEditingDayBalance(false)
    setDayBalanceDraft('')
  }

  function set(key, value) {
    if (key === 'desc') setDescTouched(true)
    setFormError('')
    setForm(current => ({ ...current, [key]: value }))
  }

  function dateStr(day) {
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }

  const lowestBalanceDip = useMemo(() => {
    let minVal = Infinity
    let minDate = ''
    let peakVal = -Infinity
    let peakDate = ''

    for (let d = 1; d <= daysInMonth; d++) {
      const ds = dateStr(d)
      const baseValue = getCalendarCashBalance({
        targetDate: ds,
        todayDate: todayStr,
        forecastMap,
        accounts: accountList,
        transfers: transferList,
        income: incomeList,
        expenses: expenseList,
        balanceOverrides: effectiveBalanceOverrides,
      })
      const cellTotalDebts = calendarViewMode === 'netWorth' ? getBuhayTotalDebts(accountList, data?.debts, ds, incomeList, expenseList) : 0
      const displayValue = calendarViewMode === 'netWorth'
        ? (baseValue + totalCryptoAssets - cellTotalDebts)
        : baseValue

      if (displayValue < minVal) {
        minVal = displayValue
        minDate = ds
      }
      if (displayValue > peakVal) {
        peakVal = displayValue
        peakDate = ds
      }
    }
    return {
      minVal: minVal === Infinity ? 0 : minVal,
      minDate,
      peakVal: peakVal === -Infinity ? 0 : peakVal,
      peakDate,
    }
  }, [daysInMonth, year, month, forecastMap, accountList, transferList, data?.debts, incomeList, expenseList, effectiveBalanceOverrides, todayStr, calendarViewMode, totalCryptoAssets])

  const upcomingMonthDeadlines = useMemo(() => {
    const list = []
    
    // Unpaid bills for this month
    Object.entries(unpaidBillsByDateKey).forEach(([dateKey, bills]) => {
      bills.forEach(bill => {
        list.push({
          id: `bill-${bill._id}-${dateKey}`,
          type: 'bill',
          name: bill.name,
          cat: bill.cat || 'Bills',
          amount: bill.amount,
          date: dateKey,
          billId: bill._id,
        })
      })
    })

    // Due debts for this month
    Object.entries(dueDebtsByDateKey).forEach(([dateKey, debts]) => {
      debts.forEach(debt => {
        list.push({
          id: `debt-${debt._id}-${dateKey}`,
          type: 'debt',
          name: debt.name,
          cat: debt.type || 'Debt',
          amount: debt.balance,
          date: dateKey,
          debtId: debt._id,
        })
      })
    })

    return list.sort((a, b) => a.date.localeCompare(b.date))
  }, [unpaidBillsByDateKey, dueDebtsByDateKey])

  const monthScheduleFeed = useMemo(() => {
    const isCurrentMonth = year === currentYear && month === currentMonth
    const isFutureMonth = year > currentYear || (year === currentYear && month > currentMonth)
    const isPastMonth = year < currentYear || (year === currentYear && month < currentMonth)
    
    const dayMap = {}

    for (let d = 1; d <= daysInMonth; d++) {
      const ds = dateStr(d)
      const dayEntries = []

      // 1. Income (actual and projected)
      const incList = allIncome.filter(tx => normalizeDate(tx.date) === ds)
      incList.forEach(tx => {
        const isPaid = isTransactionPaid(tx)
        dayEntries.push({
          id: `feed-inc-${tx._id || ds}-${tx.amount}`,
          type: 'income',
          category: 'income',
          title: tx.desc || tx.cat || 'Income',
          sub: tx.accountId ? (accountLookup[tx.accountId]?.name || 'Account') : (tx.cat || 'Salary'),
          amount: Number(tx.amount) || 0,
          dateKey: ds,
          day: d,
          icon: '💰',
          badgeText: isPaid ? 'Received' : (tx.isProjected || tx._isProjected ? 'Projected' : 'Pending'),
          isPaid,
          isProjected: Boolean(tx.isProjected || tx._isProjected),
          tx,
        })
      })

      // 2. One-time bills only. Recurring bills are already represented once
      // in the shared ledger as scheduled expense entries.
      const billList = (data?.bills || []).filter(b => {
        if (b.freq) return false
        const dates = getBillOccurrencesForMonth(b, year, month)
        return dates.includes(ds)
      })
      billList.forEach(bill => {
        const isPaid = isBillPaidForPeriod(bill, ds)
        const isFuture = ds > todayStr
        dayEntries.push({
          id: `feed-bill-${bill._id}-${ds}`,
          type: 'bill',
          category: 'bills',
          title: bill.name,
          sub: `${bill.cat || 'Bill'}${bill.accountId ? ` · ${accountLookup[bill.accountId]?.name || ''}` : ''}`,
          amount: Number(bill.amount) || 0,
          dateKey: ds,
          day: d,
          icon: '📄',
          badgeText: isPaid ? 'Paid' : (bill.autoDeduct && isFuture ? '⚡ Auto-deduct scheduled' : 'Due'),
          isPaid,
          autoDeduct: Boolean(bill.autoDeduct),
          billId: bill._id,
        })
      })

      // 3. Debts - Due Dates
      const dueList = dueDebtsByDateKey[ds] || []
      dueList.forEach(debt => {
        const isCc = debt.type === 'Credit Card'
        const isPaid = (debt.balance || 0) <= 0
        dayEntries.push({
          id: `feed-due-${debt._id}-${ds}`,
          type: 'debt-due',
          category: 'debts',
          title: debt.name,
          sub: `${isCc ? 'Credit Card Due' : 'Loan Due'}${debt.accountId ? ` · ${accountLookup[debt.accountId]?.name || ''}` : ''}`,
          amount: debt.minPayment > 0 ? Number(debt.minPayment) : (Number(debt.balance) || 0),
          fullBalance: Number(debt.balance) || 0,
          minAmount: Number(debt.minPayment) || 0,
          dateKey: ds,
          day: d,
          icon: isCc ? '💳' : '🏦',
          badgeText: isPaid ? 'Settled' : 'Payment Due',
          isPaid,
          debt,
          isCreditCard: isCc,
        })
      })

      // 4. Debts - Statement Cutoff Closures
      const stmtList = statementDebtsByDateKey[ds] || []
      stmtList.forEach(debt => {
        dayEntries.push({
          id: `feed-stmt-${debt._id}-${ds}`,
          type: 'debt-stmt',
          category: 'debts',
          title: `${debt.name} Cut-off`,
          sub: `Billing cycle closes on Day ${debt.statementDate}`,
          amount: Number(debt.balance) || 0,
          dateKey: ds,
          day: d,
          icon: '📋',
          badgeText: 'Cycle Closes',
          isPaid: true,
          debt,
          isStatement: true,
        })
      })

      // 5. Expenses (actual and projected)
      const expList = allExpenses.filter(tx => normalizeDate(tx.date) === ds)
      expList.forEach(tx => {
        const isPaid = isTransactionPaid(tx)
        dayEntries.push({
          id: `feed-exp-${tx._id || ds}-${tx.amount}`,
          type: 'expense',
          category: 'expenses',
          title: tx.desc || tx.cat || 'Expense',
          sub: tx.accountId ? (accountLookup[tx.accountId]?.name || 'Account') : (tx.cat || 'Expense'),
          amount: Number(tx.amount) || 0,
          dateKey: ds,
          day: d,
          icon: '💸',
          badgeText: isPaid ? 'Paid' : (tx.isProjected || tx._isProjected ? 'Projected' : 'Pending'),
          isPaid,
          isProjected: Boolean(tx.isProjected || tx._isProjected),
          tx,
        })
      })

      // 6. Transfers
      const trsfList = allTransfers.filter(tx => normalizeDate(tx.date) === ds)
      trsfList.forEach(tx => {
        dayEntries.push({
          id: `feed-trsf-${tx._id || ds}`,
          type: 'transfer',
          category: 'transfers',
          title: tx.desc || 'Transfer',
          sub: `${tx.fromGoalName || tx.fromAccountName || 'Cash'} → ${tx.toGoalName || tx.toAccountName || 'Bank'}`,
          amount: Number(tx.amount) || 0,
          dateKey: ds,
          day: d,
          icon: '⇄',
          badgeText: 'Transfer',
          isPaid: true,
          tx,
        })
      })

      if (dayEntries.length > 0) {
        const baseValue = getCalendarCashBalance({
          targetDate: ds,
          todayDate: todayStr,
          forecastMap,
          accounts: accountList,
          transfers: transferList,
          income: incomeList,
          expenses: expenseList,
          balanceOverrides: effectiveBalanceOverrides,
        })
        const cellTotalDebts = calendarViewMode === 'netWorth' ? getBuhayTotalDebts(accountList, data?.debts, ds, incomeList, expenseList) : 0
        const dayBalance = calendarViewMode === 'netWorth'
          ? (baseValue + totalCryptoAssets - cellTotalDebts)
          : baseValue

        dayMap[ds] = {
          dateKey: ds,
          day: d,
          dayLabel: new Date(`${ds}T00:00:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' }),
          isToday: ds === todayStr,
          isPast: ds < todayStr,
          isFuture: ds > todayStr,
          dayBalance,
          entries: dayEntries,
        }
      }
    }

    const sortedDays = Object.values(dayMap).sort((a, b) => a.dateKey.localeCompare(b.dateKey))

    let totalItems = 0
    let incomeCount = 0
    let billsCount = 0
    let debtsCount = 0
    let expensesCount = 0
    let transfersCount = 0

    sortedDays.forEach(group => {
      group.entries.forEach(entry => {
        totalItems++
        if (entry.category === 'income') incomeCount++
        else if (entry.category === 'bills') billsCount++
        else if (entry.category === 'debts') debtsCount++
        else if (entry.category === 'expenses') expensesCount++
        else if (entry.category === 'transfers') transfersCount++
      })
    })

    const filteredDays = sortedDays.map(group => {
      let filteredEntries = group.entries

      if (scheduleScope === 'upcoming' && isCurrentMonth) {
        filteredEntries = filteredEntries.filter(entry => {
          if (group.dateKey >= todayStr) return true
          if (!entry.isPaid) return true
          return false
        })
      }

      if (scheduleCategory !== 'all') {
        filteredEntries = filteredEntries.filter(entry => entry.category === scheduleCategory)
      }

      return {
        ...group,
        entries: filteredEntries,
      }
    }).filter(group => group.entries.length > 0)

    return {
      days: filteredDays,
      counts: {
        all: totalItems,
        income: incomeCount,
        bills: billsCount,
        debts: debtsCount,
        expenses: expensesCount,
        transfers: transfersCount,
      },
      hasAny: totalItems > 0,
      isCurrentMonth,
      isFutureMonth,
      isPastMonth,
    }
  }, [
    year,
    month,
    daysInMonth,
    allIncome,
    allExpenses,
    allTransfers,
    data?.bills,
    dueDebtsByDateKey,
    statementDebtsByDateKey,
    forecastMap,
    transferList,
    calendarViewMode,
    totalCryptoAssets,
    accountList,
    data?.debts,
    incomeList,
    expenseList,
    effectiveBalanceOverrides,
    accountLookup,
    scheduleScope,
    scheduleCategory,
    currentYear,
    currentMonth,
    todayStr,
  ])

  function jumpToToday() {
    playTick()
    setYear(currentYear)
    setMonth(currentMonth)
    setSelected(todayStr)
  }

  function closeSelectedDay() {
    playTick()
    if (dayBalanceSaving || recurringDateSaving || submitLockRef.current) return
    if (recurringDateTarget) {
      closeRecurringDateEditor()
      return
    }
    if (showModal) closeTransactionEditor()
    if (editingDayBalance) closeDayBalanceEditor()
    setSelected(null)
    if (!isMobile && selectedDayReturnFocusRef.current?.isConnected) selectedDayReturnFocusRef.current.focus({ preventScroll: true })
  }

  function getDayData(day) {
    return dayEvents.get(dateStr(day)) || { income: [], expenses: [], transfers: [] }
  }

  function openScheduledDay(ds, trigger) {
    selectedDayReturnFocusRef.current = trigger || document.activeElement
    playTick()
    setSelected(ds)
    if (!isMobile) {
      requestAnimationFrame(() => {
        document.getElementById('buhay-calendar')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
      })
    }
  }

  function openComposer(type = 'income') {
    if (submitLockRef.current) return
    submitAttemptRef.current = null
    playTick()
    transactionReturnFocusRef.current = document.activeElement
    focusProxyRef.current?.focus({ preventScroll: true })
    const nextDraft = getEmptyForm(type, defaultAccountId)
    closeDayBalanceEditor()
    flushSync(() => {
      setEditTx(null)
      setModalType(type)
      setForm(nextDraft)
      setShowPresetBrowser(false)
      setDescTouched(false)
      setFormError('')
      setShowModal(true)
    })
    amountInputRef.current?.focus()
  }

  function openComposerForDate(type = 'income', targetDate = selected || todayStr) {
    if (!targetDate) return
    if (selected === targetDate) {
      openComposer(type)
      return
    }
    setPendingComposerAction({ type, date: targetDate, token: Date.now() })
    setSelected(targetDate)
  }

  const calTouchStartRef = useRef({ x: 0, y: 0 })
  const lastDayTapRef = useRef({ ds: '', time: 0 })

  function handleGridTouchStart(e) {
    if (!e.touches?.[0]) return
    const t = e.touches[0]
    calTouchStartRef.current = { x: t.clientX, y: t.clientY }
  }

  function handleGridTouchEnd(e) {
    if (!e.changedTouches?.[0]) return
    const t = e.changedTouches[0]
    const dx = t.clientX - calTouchStartRef.current.x
    const dy = t.clientY - calTouchStartRef.current.y
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) {
        triggerHaptic('light')
        playHapticTick(900, 0.03)
        next()
      } else {
        triggerHaptic('light')
        playHapticTick(750, 0.03)
        prev()
      }
    }
  }

  function handleDayCellClick(ds, trigger) {
    selectedDayReturnFocusRef.current = trigger || document.activeElement
    playTick()
    const now = Date.now()
    if (lastDayTapRef.current.ds === ds && now - lastDayTapRef.current.time < 300) {
      lastDayTapRef.current = { ds: '', time: 0 }
      triggerHaptic('medium')
      playHapticTick(1100, 0.04)
      openComposerForDate('expense', ds)
    } else {
      lastDayTapRef.current = { ds, time: now }
      setSelected(ds)
    }
  }

  function clearComposerPreset(nextType = modalType, nextCat = 'Other', nextSubcat = 'Miscellaneous') {
    const resolvedCat = sanitizeTransactionCategory(nextType, nextCat)
    const resolvedSubcat = sanitizeTransactionSubcategory(nextType, resolvedCat, nextSubcat)
    setShowPresetBrowser(false)
    setForm(current => ({
      ...current,
      cat: resolvedCat,
      subcat: resolvedSubcat,
      presetKey: '',
      desc: descTouched ? current.desc : getSuggestedDescription(nextType, resolvedCat, resolvedSubcat),
    }))
    setFormError('')
  }

  function applyComposerPreset(nextPresetKey) {
    playTick()
    const preset = getPresetByKey(modalType, nextPresetKey)
    if (!preset || preset.isCustom) {
      clearComposerPreset(modalType, 'Other', 'Miscellaneous')
      return
    }
    setShowPresetBrowser(false)
    setForm(current => ({
      ...current,
      cat: preset.cat,
      subcat: preset.subcat,
      presetKey: preset.key,
      desc: preset.desc || preset.label,
    }))
    setDescTouched(false)
    setFormError('')
  }

  function applyComposerCategory(nextCat) {
    playTick()
    const resolvedCat = sanitizeTransactionCategory(modalType, nextCat)
    const resolvedSubcat = getTransactionSubcategories(modalType, resolvedCat)[0]
    setForm(current => ({
      ...current,
      cat: resolvedCat,
      subcat: resolvedSubcat,
      presetKey: '',
      desc: descTouched ? current.desc : getSuggestedDescription(modalType, resolvedCat, resolvedSubcat),
    }))
    setFormError('')
  }

  function applyComposerSubcategory(nextSubcat) {
    playTick()
    const resolvedSubcat = sanitizeTransactionSubcategory(modalType, form.cat, nextSubcat)
    setForm(current => ({
      ...current,
      subcat: resolvedSubcat,
      presetKey: '',
      desc: descTouched ? current.desc : getSuggestedDescription(modalType, current.cat, resolvedSubcat),
    }))
    setFormError('')
  }

  function switchComposerType(nextType) {
    playTick()
    if (nextType === modalType) return
    const nextDraft = getEmptyForm(nextType, initializeComposerAccountId(form.accountId, defaultAccountId))
    setModalType(nextType)
    setShowPresetBrowser(false)
    setForm(nextDraft)
    setDescTouched(false)
    setFormError('')
  }

  function openEdit(tx) {
    if (submitLockRef.current) return
    submitAttemptRef.current = null
    playTick()
    const nextType = tx.type || 'income'
    const nextCat = sanitizeTransactionCategory(nextType, tx.cat)
    const nextMatchedPreset =
      getPresetByKey(nextType, tx.presetKey || '')
      || findPresetByLabel(nextType, tx.desc || '')
    const nextSubcat = sanitizeTransactionSubcategory(nextType, nextCat, tx.subcat || nextMatchedPreset?.subcat)
    const nextDesc = tx.desc || ''
    transactionReturnFocusRef.current = document.activeElement
    focusProxyRef.current?.focus({ preventScroll: true })
    closeDayBalanceEditor()
    flushSync(() => {
      setEditTx(tx)
      setModalType(nextType)
      setShowPresetBrowser(false)
      setForm({
        desc: nextDesc,
        amount: String(tx.amount || ''),
        type: nextType,
        cat: nextCat,
        subcat: nextSubcat,
        presetKey: nextMatchedPreset && !nextMatchedPreset.isCustom && nextMatchedPreset.cat === nextCat && nextMatchedPreset.subcat === nextSubcat
          ? nextMatchedPreset.key
          : '',
        recur: tx.recur || '',
        accountId: tx.accountId || '',
        paymentStatus: tx.paymentStatus || 'paid',
        billingCycle: tx.billingCycle || 'auto',
      })
      setDescTouched(Boolean(nextDesc))
      setFormError('')
      setShowModal(true)
    })
    amountInputRef.current?.focus()
  }

  function closeTransactionEditor(force = false) {
    if (submitLockRef.current && force !== true) return
    submitAttemptRef.current = null
    setShowModal(false)
    setEditTx(null)
    setModalType('income')
    setShowPresetBrowser(false)
    setForm(getEmptyForm('income', defaultAccountId))
    setDescTouched(false)
    setFormError('')
    setFormSaving(false)
  }

  function openRecurringDateEditor(tx) {
    if (!tx?._projected || !tx?._sourceId) return
    recurringReturnFocusRef.current = document.activeElement
    setRecurringDateTarget(tx)
    setRecurringDateDraft(todayStr)
    setRecurringDateSaving(false)
  }

  function closeRecurringDateEditor(force = false) {
    if (recurringDateSaving && !force) return
    setRecurringDateTarget(null)
    setRecurringDateDraft(todayStr)
    setRecurringDateSaving(false)
  }

  function showEntryFeedback(nextFeedback) {
    setEntryFeedback(nextFeedback)
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = window.setTimeout(() => {
      setEntryFeedback(null)
    }, 4200)
  }

  function buildEntryFeedback() {
    const title = editTx
      ? 'Transaction updated'
      : modalType === 'income'
        ? 'Income logged'
        : 'Expense tracked'

    let tone = modalType === 'income' ? 'var(--accent)' : 'var(--blue)'
    let body = editTx
      ? 'Your ledger has been updated and the forecast is refreshed.'
      : modalType === 'income'
        ? 'Nice. Keeping income current makes the rest of the month easier to trust.'
        : 'Logged. Honest tracking is what turns this into a real control panel.'

    if (formImpact?.msg) {
      body = formImpact.msg
      if (formImpact.level === 'negative') tone = 'var(--red)'
      else if (formImpact.level === 'tight') tone = 'var(--amber)'
      else if (formImpact.level === 'healthy') tone = 'var(--accent)'
    }

    return { title, body, tone }
  }

  function openDayBalanceEditor() {
    playTick()
    if (!selected) return
    if (selected === todayStr) {
      notifyApp({
        title: 'Today follows Accounts',
        message: 'Update the linked account balance in Accounts. Calendar keeps today synced automatically.',
        tone: 'info',
      })
      return
    }
    const nextValue = Number.isFinite(Number(selectedDayBalance)) ? Number(selectedDayBalance).toFixed(2) : '0.00'
    setEditingDayBalance(true)
    setDayBalanceDraft(nextValue)
  }

  function closeDayBalanceEditor() {
    setEditingDayBalance(false)
    setDayBalanceDraft('')
  }

  async function handleSaveDayBalance() {
    playTick()
    if (!selected) return
    const rawValue = dayBalanceDraft.trim()
    if (!rawValue) {
      notifyApp({ title: 'Balance needed', message: 'Enter a valid opening balance before saving.', tone: 'warning' })
      return
    }
    const value = Number(rawValue)
    if (!Number.isFinite(value)) {
      notifyApp({ title: 'Check balance', message: 'Enter a valid opening balance before saving.', tone: 'warning' })
      return
    }

    setDayBalanceSaving(true)
    try {
      await fsSetDailyBalanceOverrideAudited(user.uid, selected, value, {
        scope: 'buhay-closing-balance',
        source: 'calendar',
      })
      if (legacyMonthStartKeyForSelectedDay) {
        await fsClearMonthStartBalance(user.uid, legacyMonthStartKeyForSelectedDay)
      }
      showEntryFeedback({
        eyebrow: 'Day balance',
        title: hasManualBalanceOnSelectedDay ? 'Balance updated' : 'Balance pinned',
        body: `${selected} now opens at ${formatRoundedBalance(value, s)}. Later days inherit from this point until another manual day balance appears.`,
        tone: 'var(--blue)',
      })
      closeDayBalanceEditor()
    } catch {
      notifyApp({ title: 'Balance not saved', message: 'Could not save the day balance right now. Try again.', tone: 'error' })
    } finally {
      setDayBalanceSaving(false)
    }
  }

  async function handleClearDayBalance() {
    playTick()
    if (!selected) return
    if (!hasManualBalanceOnSelectedDay) {
      closeDayBalanceEditor()
      return
    }

    setDayBalanceSaving(true)
    try {
      if (Object.prototype.hasOwnProperty.call(dailyBalanceOverrides, selected)) {
        await fsClearDailyBalanceOverrideAudited(user.uid, selected, {
          scope: 'buhay-closing-balance',
          source: 'calendar',
        })
      }
      if (legacyMonthStartKeyForSelectedDay) {
        await fsClearMonthStartBalance(user.uid, legacyMonthStartKeyForSelectedDay)
      }
      showEntryFeedback({
        eyebrow: 'Day balance',
        title: 'Balance reset',
        body: `${selected} is back on automatic calculation from your ledger and prior anchors.`,
        tone: 'var(--accent)',
      })
      closeDayBalanceEditor()
    } catch {
      notifyApp({ title: 'Balance not reset', message: 'Could not reset the day balance right now. Try again.', tone: 'error' })
    } finally {
      setDayBalanceSaving(false)
    }
  }

  async function handleSave() {
    if (submitLockRef.current) return
    playTick()
    const amount = parseFloat(form.amount)
    const targetDate = editTx?.date || selected
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError('Add a valid amount before saving.')
      return
    }
    if (!editTx && !selected) {
      setFormError('Pick a date on the calendar before saving.')
      return
    }
    if (missingComposerAccountError) {
      setFormError(missingComposerAccountError)
      return
    }
    if (!tryBeginTransactionSubmit(submitLockRef)) return
    setFormSaving(true)
    setFormError('')

    try {
      const targetAccId = resolvedFormAccountId
      const targetAccount = accountLookup[targetAccId] || null
      const isCreditCard = targetAccount?.type === 'Credit Card'
      const common = {
        desc: form.desc.trim(),
        amount,
        cat: form.cat,
        subcat: form.subcat,
        presetKey: form.presetKey || '',
        recur: form.recur,
        paymentStatus: form.paymentStatus,
        accountId: targetAccId,
        accountBalanceLinked: formAccountIsLinked,
        ...(isCreditCard ? { billingCycle: form.billingCycle || 'auto' } : {}),
      }

      if (editTx) {
        const col = editTx.type === 'income' ? 'income' : 'expenses'
        await fsUpdateTransaction(user.uid, col, editTx, common, data.accounts)
      } else {
        const col = modalType === 'income' ? 'income' : 'expenses'
        const payload = { ...common, date: targetDate, type: modalType }
        const transactionId = getComposerSubmitId(submitAttemptRef, [user.uid, col], payload, createOfflineTransactionId)
        await fsAddTransaction(user.uid, col, payload, data.accounts, transactionId)
      }
      showEntryFeedback(buildEntryFeedback())
      closeTransactionEditor(true)
    } catch (error) {
      console.error(error)
      setFormError('Could not save this transaction. Please check your connection and try again.')
    } finally {
      endTransactionSubmit(submitLockRef)
      setFormSaving(false)
    }
  }

  async function handleDelete(tx) {
    playTick()
    if (tx._projected) {
      notifyApp({
        title: 'Projection only',
        message: 'This entry is only a projection. Edit or remove the original recurring transaction instead.',
        tone: 'warning',
      })
      return false
    }
    if (!(await confirmApp({
      title: `Delete ${tx.desc || 'this transaction'}?`,
      message: `This entry from ${formatDisplayDate(tx.date) || tx.date || 'this day'} will be removed. Linked account balances will be updated.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
    }))) return false
    try {
      await fsDeleteTransaction(user.uid, tx.type === 'income' ? 'income' : 'expenses', tx, data.accounts)
      notifyApp({ title: 'Transaction deleted', message: `${tx.desc || 'The entry'} was removed and your balance was updated.`, tone: 'success' })
      return true
    } catch (error) {
      console.error(error)
      notifyApp({ title: 'Delete failed', message: 'Could not delete this transaction. Try again.', tone: 'error' })
      return false
    }
  }

  async function handleDeleteTransfer(transfer) {
    if (!user?.uid) return false
    playTick()
    if (!(await confirmApp({
      title: `Delete ${transfer.desc || 'this transfer'}?`,
      message: `This transfer from ${formatDisplayDate(transfer.date) || transfer.date || 'this day'} will be removed. Linked account balances will be reverted.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
    }))) return false
    try {
      await fsDeleteTransfer(user.uid, transfer, data.accounts, data.goals)
      notifyApp({ title: 'Transfer deleted', message: 'The transfer was removed and balances were reversed.', tone: 'success' })
      return true
    } catch (error) {
      console.error(error)
      notifyApp({ title: 'Delete failed', message: error.message || 'Could not delete this transfer. Try again.', tone: 'error' })
      return false
    }
  }

  async function handleTogglePaymentStatus(tx) {
    playTick()
    if (tx._projected) {
      await handleSettleProjectedNow(tx)
      return
    }

    const nextStatus = isTransactionPaid(tx) ? 'unpaid' : 'paid'
    const collection = tx.type === 'income' ? 'income' : 'expenses'
    try {
      await fsSetTransactionPaymentStatus(user.uid, collection, tx, nextStatus, data.accounts)
      showEntryFeedback({
        eyebrow: 'Payment status',
        title: nextStatus === 'paid' ? 'Marked paid' : 'Marked unpaid',
        body: nextStatus === 'paid'
          ? 'This entry counts in balances and totals again.'
          : 'This entry stays visible, but it is no longer counted in balances or totals.',
        tone: nextStatus === 'paid' ? 'var(--accent)' : 'var(--amber)',
      })
    } catch {
      notifyApp({
        title: 'Status not updated',
        message: 'Could not update this transaction right now. Try again.',
        tone: 'error',
      })
    }
  }

  function handleFastPayDebt(debt, amount, dateKey) {
    if (!user?.uid || !debt?.accountId || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      notifyApp({ title: 'Cannot record payment', message: 'Missing account or valid amount.', tone: 'warning' }); return
    }
    if (debtPaymentLock.current) return
    const candidates = (data.accounts || []).filter(a => a._id !== debt.accountId && a.type !== 'Credit Card')
    if (!candidates.length) { notifyApp({ title: 'No payment account', message: 'Add a cash, bank, or e-wallet account first.', tone: 'warning' }); return }
    setDebtPaymentDraft({ debt, amount: Number(amount), periodKey: dateKey, date: today(), fromAccountId: '' })
  }
  async function commitFastPayDebt() {
    if (debtPaymentLock.current || !debtPaymentDraft) return
    const { debt,amount,date,fromAccountId } = debtPaymentDraft
    const account = (data.accounts || []).find(a => a._id === fromAccountId && a._id !== debt.accountId && a.type !== 'Credit Card')
    if (!account) { notifyApp({ title: 'Choose payment account', message: 'Select the account the money came from.', tone: 'warning' }); return }
    const payload = { amount, fromAccountId, toAccountId: debt.accountId, date, desc: `Payment: ${debt.name}`, source: 'debt-payment', debtPayment: { debtId: debt.isSynthesized ? '' : debt._id, periodKey: debt.type === 'Credit Card' ? (debtPaymentDraft.periodKey || date) : (debtPaymentDraft.periodKey || date).slice(0,7) } }
    if (!tryBeginTransactionSubmit(debtPaymentLock)) return
    setDebtPaymentSaving(true)
    try {
      await fsTransferAccounts(user.uid,{...payload,operationId:getComposerSubmitId(debtPaymentAttempt,[user.uid,'debt-payment'],payload,createOfflineTransactionId)},data.accounts)
      debtPaymentAttempt.current = null; setDebtPaymentDraft(null)
      notifyApp({title:'Payment recorded',message:`Recorded ${fmt(amount,symbol)} from ${account.name} to ${debt.name}. Buhay does not send money.`,tone:'success'})
    } catch (error) { notifyApp({title:'Payment not recorded',message:error.message || 'Could not save payment.',tone:'error'}) }
    finally { endTransactionSubmit(debtPaymentLock); setDebtPaymentSaving(false) }
  }

  async function handleLogProjected(tx) {
    playTick()
    if (!tx?._projected || !tx?._sourceId) return
    if (selectedDateLocked) {
      notifyApp({ title: 'Date locked', message: 'You cannot add entries on a locked date.', tone: 'warning' })
      return
    }

    const actionKey = getRecurringActionKey(tx)
    const col = tx.type === 'income' ? 'income' : 'expenses'
    const existingEntries = tx.type === 'income' ? allIncome : allExpenses
    if (hasLoggedRecurringCycle(existingEntries, tx)) {
      notifyApp({
        title: 'Cycle already recorded',
        message: 'That recurring cycle already has a real entry. Edit the real entry instead of recording it again.',
        tone: 'warning',
      })
      return
    }
    if (actionKey && pendingRecurringActions[actionKey]) return

    const accountId = tx.accountId || ''
    try {
      if (actionKey) {
        setPendingRecurringActions(current => ({ ...current, [actionKey]: true }))
      }
      await fsAddTransaction(user.uid, col, {
        desc: tx.desc || '',
        amount: Number(tx.amount) || 0,
        date: tx.date || selected,
        cat: tx.cat || 'Other',
        subcat: tx.subcat || 'Miscellaneous',
        presetKey: tx.presetKey || '',
        recur: '',
        type: tx.type,
        paymentStatus: 'paid',
        accountId,
        accountBalanceLinked: composerAccountIsLinked(accountId, tx),
        recurrenceSourceId: tx._sourceId,
        recurrenceOccurrenceKey: normalizeDate(tx._occurrenceKey || tx.date),
        source: 'recurrence-log',
      }, data.accounts)

      showEntryFeedback({
        eyebrow: 'Recurring',
        title: 'Recorded on due date',
        body: `Recorded on ${formatRecurringDateLabel(tx.date || selected)} for the ${formatRecurringDateLabel(getRecurringOccurrenceKey(tx))} cycle.`,
        tone: 'var(--accent)',
      })
    } catch {
      notifyApp({
        title: 'Could not log entry',
        message: 'Try again in a moment.',
        tone: 'error',
      })
    } finally {
      if (actionKey) {
        setPendingRecurringActions(current => {
          const next = { ...current }
          delete next[actionKey]
          return next
        })
      }
    }
  }

  async function handleSettleProjectedNow(tx) {
    playTick()
    if (!tx?._projected || !tx?._sourceId) return

    const actualDate = todayStr
    const occurrenceKey = normalizeDate(tx._occurrenceKey || tx.date)
    const actionKey = getRecurringActionKey(tx)
    const col = tx.type === 'income' ? 'income' : 'expenses'
    const existingEntries = tx.type === 'income' ? allIncome : allExpenses
    if (hasLoggedRecurringCycle(existingEntries, tx)) {
      notifyApp({
        title: 'Cycle already settled',
        message: 'That recurring cycle already has a real entry. Edit the real entry instead of settling it again.',
        tone: 'warning',
      })
      return
    }
    if (actionKey && pendingRecurringActions[actionKey]) return

    const accountId = tx.accountId || ''

    try {
      if (actionKey) {
        setPendingRecurringActions(current => ({ ...current, [actionKey]: true }))
      }
      await fsAddTransaction(user.uid, col, {
        desc: tx.desc || '',
        amount: Number(tx.amount) || 0,
        date: actualDate,
        cat: tx.cat || 'Other',
        subcat: tx.subcat || 'Miscellaneous',
        presetKey: tx.presetKey || '',
        recur: '',
        type: tx.type,
        paymentStatus: 'paid',
        accountId,
        accountBalanceLinked: composerAccountIsLinked(accountId, tx),
        recurrenceSourceId: tx._sourceId,
        recurrenceOccurrenceKey: occurrenceKey,
        source: 'recurrence-pay-now',
      }, data.accounts)

      showEntryFeedback({
        eyebrow: 'Recurring',
        title: tx.type === 'expense' ? 'Cycle settled' : 'Cycle recorded',
        body: `${tx.type === 'expense' ? 'Paid' : 'Recorded'} on ${formatRecurringDateLabel(actualDate)} for the ${formatRecurringDateLabel(occurrenceKey)} cycle.`,
        tone: tx.type === 'expense' ? 'var(--red)' : 'var(--accent)',
      })
    } catch {
      notifyApp({
        title: 'Could not settle cycle',
        message: 'Try again in a moment.',
        tone: 'error',
      })
    } finally {
      if (actionKey) {
        setPendingRecurringActions(current => {
          const next = { ...current }
          delete next[actionKey]
          return next
        })
      }
    }
  }

  async function handleSaveRecurringDate() {
    if (!recurringDateTarget?._projected || !recurringDateTarget?._sourceId) return

    const actualDate = normalizeDate(recurringDateDraft)
    if (!actualDate) {
      notifyApp({
        title: 'Choose a date',
        message: 'Pick the real payment date before saving this recurring cycle.',
        tone: 'warning',
      })
      return
    }

    const tx = recurringDateTarget
    const occurrenceKey = getRecurringOccurrenceKey(tx)
    const actionKey = getRecurringActionKey(tx)
    const col = tx.type === 'income' ? 'income' : 'expenses'
    const existingEntries = tx.type === 'income' ? allIncome : allExpenses
    if (hasLoggedRecurringCycle(existingEntries, tx)) {
      notifyApp({
        title: 'Cycle already settled',
        message: 'That recurring cycle already has a real entry. Edit the real entry instead of settling it again.',
        tone: 'warning',
      })
      closeRecurringDateEditor(true)
      return
    }
    if (actionKey && pendingRecurringActions[actionKey]) return

    const accountId = tx.accountId || ''

    try {
      setRecurringDateSaving(true)
      if (actionKey) {
        setPendingRecurringActions(current => ({ ...current, [actionKey]: true }))
      }
      await fsAddTransaction(user.uid, col, {
        desc: tx.desc || '',
        amount: Number(tx.amount) || 0,
        date: actualDate,
        cat: tx.cat || 'Other',
        subcat: tx.subcat || 'Miscellaneous',
        presetKey: tx.presetKey || '',
        recur: '',
        type: tx.type,
        paymentStatus: 'paid',
        accountId,
        accountBalanceLinked: composerAccountIsLinked(accountId, tx),
        recurrenceSourceId: tx._sourceId,
        recurrenceOccurrenceKey: occurrenceKey,
        source: 'recurrence-custom-date',
      }, data.accounts)

      showEntryFeedback({
        eyebrow: 'Recurring',
        title: tx.type === 'expense' ? 'Cycle settled' : 'Cycle recorded',
        body: `${tx.type === 'expense' ? 'Paid' : 'Recorded'} on ${formatRecurringDateLabel(actualDate)} for the ${formatRecurringDateLabel(occurrenceKey)} cycle.`,
        tone: tx.type === 'expense' ? 'var(--red)' : 'var(--accent)',
      })
      closeRecurringDateEditor()
    } catch {
      notifyApp({
        title: 'Could not save date',
        message: 'Try again in a moment.',
        tone: 'error',
      })
    } finally {
      setRecurringDateSaving(false)
      if (actionKey) {
        setPendingRecurringActions(current => {
          const next = { ...current }
          delete next[actionKey]
          return next
        })
      }
    }
  }

  function handleEditRecurrence(tx) {
    if (!tx?._projected || !tx?._sourceId) return
    const masterList = tx.type === 'income' ? incomeList : expenseList
    const source = masterList.find(item => item && item._id === tx._sourceId)
    if (!source) {
      notifyApp({
        title: 'Original not found',
        message: 'Could not find the original recurring transaction. It may have been deleted.',
        tone: 'warning',
      })
      return
    }
    openEdit(source)
  }

  async function handleGoalUpdate(goal) {
    const value = Number(goalInput)
    if (!String(goalInput).trim() || !Number.isFinite(value) || value < 0) {
      notifyApp({ title: 'Check saved amount', message: 'Enter a valid savings amount of zero or more.', tone: 'warning' })
      return
    }
    const target = Number(goal.target)
    if (!Number.isFinite(target) || target < 0) {
      notifyApp({ title: 'Check goal target', message: 'Review the goal target in Savings before updating its progress.', tone: 'warning' })
      return
    }
    const next = Math.min(target, value)
    const pocketBalance = Number(goal.pocketBalance) || 0
    if (next < pocketBalance) {
      notifyApp({ title: 'Move money out first', message: 'Current saved cannot be less than money moved from an account. Transfer money out or adjust the goal target in Savings first.', tone: 'warning' })
      return
    }
    try {
      await fsUpdateSavingsGoal(user.uid, goal._id, { current: next }, goal.current)
      setEditGoalId(null)
      setGoalInput('')
    } catch {
      notifyApp({ title: 'Save failed', message: 'Could not update savings progress. Reopen the goal and review its latest balance.', tone: 'error' })
    }
  }

  const selectedIncome = selected ? allIncome.filter(tx => normalizeDate(tx.date) === selected) : []
  const selectedExpenses = selected ? allExpenses.filter(tx => normalizeDate(tx.date) === selected) : []
  const selectedTransfers = selected ? allTransfers.filter(tx => normalizeDate(tx.date) === selected) : []
  const selectedDueDebts = selected ? (dueDebtsByDateKey[selected] || []) : []
  const selectedStatementDebts = selected ? (statementDebtsByDateKey[selected] || []) : []
  const selectedDayCount = selectedIncome.length + selectedExpenses.length + selectedTransfers.length
  const selectedDayIncome = selectedIncome.filter(isTransactionPaid).reduce((sum, tx) => sum + (tx.amount || 0), 0)
  const selectedDayExpense = selectedExpenses.filter(isTransactionPaid).reduce((sum, tx) => sum + (tx.amount || 0), 0)
  const selectedDayNet = selectedDayIncome - selectedDayExpense
  const selectedDayUnpaidCount = [...selectedIncome, ...selectedExpenses].filter(tx => !tx._projected && !isTransactionPaid(tx)).length
  const selectedDayIsToday = Boolean(selected && selected === todayStr)
  const selectedDayIsFuture = Boolean(selected && selected > todayStr)
  const selectedDayRawBalance = selected
    ? getCalendarCashBalance({
      targetDate: selected,
      todayDate: todayStr,
      forecastMap,
      accounts: accountList,
      transfers: transferList,
      income: incomeList,
      expenses: expenseList,
      balanceOverrides: effectiveBalanceOverrides,
    })
    : 0


  const selectedDayTotalDebts = getBuhayTotalDebts(accountList, data?.debts, selected, incomeList, expenseList)
  const selectedDayNetWorth = selectedDayRawBalance + totalCryptoAssets - selectedDayTotalDebts
  const selectedDayBalance = calendarViewMode === 'netWorth'
    ? selectedDayNetWorth
    : selectedDayRawBalance
  const selectedDayAutoBalance = selected
    ? getBalanceAtDate(accountList, transferList, incomeList, expenseList, selected)
    : 0
  const isCurrentMonthView = year === currentYear && month === currentMonth
  const defaultBalanceDate = useMemo(() => {
    const fallbackDay = isCurrentMonthView
      ? Math.min(currentDay, daysInMonth)
      : daysInMonth
    return dateStr(fallbackDay)
  }, [currentDay, daysInMonth, isCurrentMonthView])
  const balanceFocusDate = selected || defaultBalanceDate
  const baseFocusValue = balanceFocusDate
    ? getCalendarCashBalance({
      targetDate: balanceFocusDate,
      todayDate: todayStr,
      forecastMap,
      accounts: accountList,
      transfers: transferList,
      income: incomeList,
      expenses: expenseList,
      balanceOverrides: effectiveBalanceOverrides,
    })
    : 0
  const focusTotalDebts = getBuhayTotalDebts(accountList, data?.debts, balanceFocusDate, incomeList, expenseList)
  const balanceFocusValue = calendarViewMode === 'netWorth'
    ? (baseFocusValue + totalCryptoAssets - focusTotalDebts)
    : baseFocusValue
  const decision = calendarDecisionPresentation({
    focusDate: balanceFocusDate,
    minDate: lowestBalanceDip.minDate,
    today: todayStr,
    mode: calendarViewMode,
    deadlines: upcomingMonthDeadlines,
    privacyMode,
  })
  const balanceRailMeta = selected
    ? 'Calendar close · includes forecast'
    : isCurrentMonthView
      ? 'Today close · includes forecast'
      : 'Forecast close · includes forecast'
  const balanceRailLabel = formatBalanceDate(balanceFocusDate)
  const balanceRailCompactLabel = balanceRailMeta

  // Today's transactions remain editable; only its manual balance pin is locked.
  const selectedDateLocked = false
  const legacyMonthStartKeyForSelectedDay = selected ? getLegacyMonthStartKeyForDate(selected, monthStartBalances) : ''
  const hasManualBalanceOnSelectedDay = Boolean(
    selected && !selectedDayIsToday
      && (
        Object.prototype.hasOwnProperty.call(dailyBalanceOverrides, selected)
        || Boolean(legacyMonthStartKeyForSelectedDay)
      ),
  )
  const nextManualBalanceDate = useMemo(() => {
    if (!selected) return ''
    return Object.keys(balanceOverrides)
      .filter(date => date > selected)
      .sort()
      .shift() || ''
  }, [balanceOverrides, selected])
  const formImpact = useMemo(() => {
    if (!selected || !form.amount || !parseFloat(form.amount)) return null
    if (form.paymentStatus === 'unpaid') {
      return {
        level: 'ok',
        msg: 'Unpaid entries stay visible on the calendar, but they do not change closing balances until you mark them paid.',
      }
    }
    if (hasManualBalanceOnSelectedDay) {
      return {
        level: 'ok',
        msg: "This day has a manual opening balance pin. Transactions on this day affect the balance but prior history doesn't carry forward.",
      }
    }
    const impact = getTransactionImpact(forecastMap, selected, parseFloat(form.amount), modalType, {
      stopAtDate: nextManualBalanceDate,
    })
    if (!impact || !nextManualBalanceDate) return impact
    return {
      ...impact,
      msg: `${impact.msg} This only carries until ${nextManualBalanceDate}, where a manual day balance takes over.`,
    }
  }, [forecastMap, selected, form.amount, form.paymentStatus, modalType, hasManualBalanceOnSelectedDay, nextManualBalanceDate])
  const accountHint = useMemo(() => {
    const targetDate = normalizeDate(editTx?.date || selected)
    const selectedAccount = accountLookup[resolvedFormAccountId]

    if (!accountList.length) {
      return 'Add an account first if you want calendar entries to update current balances automatically.'
    }
    if (!resolvedFormAccountId) {
      return 'No account selected. This entry will stay in the ledger only and will not change current account balances.'
    }

    const isCreditCard = String(selectedAccount?.type || '').toLowerCase() === 'credit card'
    const ccAction = modalType === 'income' ? 'reduce outstanding debt' : 'increase outstanding debt'

    if (!formAccountIsLinked) {
      return `${selectedAccount?.name || 'Selected account'} is a reference only. This entry will not affect current account balances.`
    }
    if (form.paymentStatus === 'unpaid') {
      return `${selectedAccount?.name || 'Selected account'} is linked, but this entry will not change balances until you mark it paid.`
    }

    let baseMsg = ''
    if (targetDate && targetDate <= todayStr) {
      baseMsg = `${selectedAccount?.name || 'Selected account'} updates right away because this date is today or earlier.`
    } else {
      baseMsg = `${selectedAccount?.name || 'Selected account'} is linked, but current balances will wait until this date arrives.`
    }

    if (isCreditCard) {
      return `💳 ${baseMsg} Mapped to a Credit Card: this will ${ccAction} by ${s}${form.amount || '0.00'}.`
    }
    return baseMsg
  }, [accountLookup, accountList.length, editTx, resolvedFormAccountId, formAccountIsLinked, form.paymentStatus, selected, todayStr, modalType, s, form.amount])

  const balanceImpact = useMemo(() => {
    const targetDate = normalizeDate(editTx?.date || selected)
    const isPaid = String(form.paymentStatus || 'paid').toLowerCase() !== 'unpaid'
    const hasAccount = Boolean(resolvedFormAccountId)
    const affectsBalances = Boolean(isPaid && formAccountIsLinked)
    const appliesNow = Boolean(affectsBalances && targetDate && targetDate <= todayStr)
    const appliesLater = Boolean(affectsBalances && targetDate && targetDate > todayStr)

    const accountLabel = hasAccount ? (accountLookup[resolvedFormAccountId]?.name || 'Selected account') : 'Ledger only'
    const affectsLabel = affectsBalances ? (appliesNow ? 'Yes (now)' : appliesLater ? 'Yes (on date)' : 'Yes') : 'No'

    const prevAccountId = editTx?.accountId || ''
    const nextAccountId = resolvedFormAccountId
    const prevAccountLabel = prevAccountId ? (accountLookup[prevAccountId]?.name || 'Previous account') : 'Ledger only'
    const nextAccountLabel = nextAccountId ? (accountLookup[nextAccountId]?.name || 'Selected account') : 'Ledger only'

    let meta = accountHint
    if (editTx && prevAccountId !== nextAccountId) {
      if (!nextAccountId) meta = 'When you save, this entry will no longer be linked to an account, so it will stop affecting balances.'
      else if (!isPaid) meta = `When you save, this entry will be linked to ${nextAccountLabel}, but it will not affect balances until you mark it paid.`
      else if (targetDate && targetDate > todayStr) meta = `When you save, this entry will be linked to ${nextAccountLabel}. Current balances update when the date arrives.`
      else meta = `When you save, the balance impact moves from ${prevAccountLabel} to ${nextAccountLabel}.`
    }

    return {
      affectsBalances,
      affectsLabel,
      accountLabel,
      meta,
    }
  }, [accountHint, accountLookup, editTx, resolvedFormAccountId, formAccountIsLinked, form.paymentStatus, selected, todayStr])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleResize = () => setIsMobile(window.innerWidth <= 768)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  useEffect(() => {
    setEditingDayBalance(false)
    setDayBalanceDraft('')
  }, [selected, year, month])

  useEffect(() => {
    if (!showModal || editTx || !defaultAccountId) return
    setForm(current => current.accountId != null ? current : { ...current, accountId: defaultAccountId })
  }, [defaultAccountId, editTx, showModal])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (onSelectedDateChange) onSelectedDateChange(selected || '')
  }, [selected, onSelectedDateChange])

  const currentModalAccount = accountLookup[resolvedFormAccountId] || null
  const isCurrentModalCreditCard = currentModalAccount?.type === 'Credit Card'
  const calendarBillingCycleOptions = useMemo(() => {
    if (!isCurrentModalCreditCard || !currentModalAccount) return []
    const targetDate = editTx?.date || selected || todayStr
    return getBillingCycleOptions(currentModalAccount, targetDate, today(), data?.debts || [])
  }, [isCurrentModalCreditCard, currentModalAccount, editTx?.date, selected, todayStr, data?.debts])


  useManagedModal({ open: showModal, panelRef: transactionModalRef,
    onClose: closeTransactionEditor, closeOnEscape: !formSaving,
    returnFocusRef: transactionReturnFocusRef, initialFocusRef: amountInputRef })
  useManagedModal({ open: !!recurringDateTarget, panelRef: recurringDateModalRef,
    onClose: closeRecurringDateEditor, closeOnEscape: !recurringDateSaving,
    returnFocusRef: recurringReturnFocusRef })

  useEffect(() => {
    if (!pendingComposerAction || selected !== pendingComposerAction.date) return undefined
    const frameId = window.requestAnimationFrame(() => {
      openComposer(pendingComposerAction.type)
      setPendingComposerAction(null)
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [pendingComposerAction, selected])

  useEffect(() => {
    if (!selected || isMobile || showModal || recurringDateTarget) return
    const panel = selectedDayRef.current
    if (panel && !panel.contains(document.activeElement)) {
      if (document.activeElement?.tagName !== 'BODY') selectedDayReturnFocusRef.current = document.activeElement
      panel.focus({ preventScroll: true })
    }
  }, [selected, isMobile])

  // Desktop selected-day panel is nonmodal; its Escape must not compete
  // with a transaction editor, confirmation or mobile day sheet.
  useEffect(() => {
    if (!selected) return
    const key = event => {
      if (event.key !== 'Escape' || hasActiveManagedModal()) return
      if (editingDayBalance) closeDayBalanceEditor()
      else closeSelectedDay()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [selected, editingDayBalance, dayBalanceSaving, recurringDateSaving, showModal])

  useEffect(() => {
    const handleGlobalKey = event => {
      const tag = document.activeElement?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      if (hasActiveManagedModal() || showModal || recurringDateTarget || editingDayBalance) return

      if (event.key === 't' || event.key === 'T') {
        event.preventDefault()
        jumpToToday()
      }
    }
    window.addEventListener('keydown', handleGlobalKey)
    return () => window.removeEventListener('keydown', handleGlobalKey)
  }, [currentYear, currentMonth, todayStr, showModal, recurringDateTarget, editingDayBalance])


  const renderedDayPanel = (
    <section
      ref={selectedDayRef}
      tabIndex={-1}
      className={calStyles.dayPanel}
      aria-labelledby={!isMobile && selected ? "calendar-day-panel-title" : undefined}
      role={!isMobile && selected ? "region" : undefined}
      onClick={event => event.stopPropagation()}
    >
      {selected ? (
        <>
          <div className={calStyles.dayPanelHandle} aria-hidden="true" />
          <div className={calStyles.dayPanelTop}>
            <div className={calStyles.dayPanelHeader}>
              <div className={calStyles.dayPanelHeaderMain}>
                <div className={calStyles.dayPanelEyebrowRow}>
                  <span className={calStyles.dayPanelEyebrow}>{formatDayPanelEyebrow(selected)}</span>
                  {selected === todayStr && <span className={calStyles.dayPanelTodayBadge}>Today</span>}
                </div>
                <div id="calendar-day-panel-title" className={calStyles.dayPanelTitle}>{formatBalanceDate(selected)}</div>
              </div>
              <div className={calStyles.dayPanelHeaderRight}>
                <button type="button" onClick={closeSelectedDay} className={calStyles.dayPanelClose} aria-label="Close day details">
                  ✕
                </button>
              </div>
            </div>
            <div className={calStyles.dayBalanceCard}>
              {(selectedIncome.length > 0 || selectedExpenses.length > 0) && (
                privacyMode ? (
                  <div className={`${calStyles.daySummary} ${calStyles.privacySummary}`}>
                    Totals are hidden while privacy mode is on.
                  </div>
                ) : (
                  <div className={calStyles.daySummary}>
                    <span style={{ color: 'var(--accent)' }}>
                      {`+${fmt(selectedDayIncome, s)}`}
                    </span>
                    <span style={{ color: 'var(--text3)' }}>·</span>
                    <span style={{ color: 'var(--red)' }}>
                      {`−${fmt(selectedDayExpense, s)}`}
                    </span>
                    <span style={{ color: 'var(--text3)' }}>·</span>
                    <span style={{ color: selectedDayNet >= 0 ? 'var(--income-ink)' : 'var(--red)', fontWeight: 600 }}>
                      {`Net ${fmt(selectedDayNet, s)}`}
                    </span>
                  </div>
                )
              )}

              {!editingDayBalance ? (
                <>
                  <div className={calStyles.dayBalanceHeader}>
                    <span className={calStyles.dayBalanceLabel}>
                      {hasManualBalanceOnSelectedDay ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          Pinned day opening balance
                          <span style={{
                            fontSize: '9px',
                            fontWeight: 'bold',
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                            background: 'color-mix(in srgb, var(--blue) 12%, transparent)',
                            color: 'var(--blue)',
                            padding: '1px 6px',
                            borderRadius: '999px',
                            border: '1px solid color-mix(in srgb, var(--blue) 30%, transparent)'
                          }}>
                            Pinned
                          </span>
                        </span>
                      ) : (
                        selectedDayIsToday
                          ? (calendarViewMode === 'netWorth' ? 'Current net worth' : 'Current cash balance')
                          : selectedDayIsFuture
                            ? 'Projected balance'
                            : 'Day balance'
                      )}
                    </span>
                    <Button type="button" variant="secondary" size="sm" onClick={openDayBalanceEditor} aria-label={`Edit opening balance for ${selected}`} disabled={selectedDayIsToday}>
                      Edit
                    </Button>
                  </div>
                  <div className={`${calStyles.dayBalanceValue} ${privacyMode ? calStyles.privacyValuePill : ''}`}>{balanceMoney(selectedDayBalance)}</div>
                  
                  <div className={calStyles.dayBalanceMeta}>
                    {calendarViewMode !== 'netWorth' && (
                      <div style={{ marginBottom: 4, fontSize: 13, fontWeight: 600, color: 'var(--text2)', fontVariantNumeric: 'tabular-nums' }}>
                        Net Worth: <span style={{ color: 'var(--text)' }}>{balanceMoney(selectedDayNetWorth)}</span>
                      </div>
                    )}
                    {selectedDayIsToday
                      ? (calendarViewMode === 'netWorth'
                        ? 'Based on current accounts, savings, crypto, and debts.'
                        : 'Synced from your Cash, Bank, and E-wallet accounts.')
                      : hasManualBalanceOnSelectedDay
                      ? 'Manual balance override active.'
                      : selectedDayIsFuture
                        ? 'Includes scheduled recurring income and expenses.'
                      : selectedDayUnpaidCount > 0
                        ? `Day balance excludes ${selectedDayUnpaidCount} unpaid entr${selectedDayUnpaidCount === 1 ? 'y' : 'ies'}.`
                        : 'Includes paid entries only.'}
                    {latestOverrideEvent?.createdAt && (
                      <div style={{ marginTop: 6, color: 'var(--text3)', fontSize: 11, lineHeight: 1.45 }}>
                        Last manual balance change: {new Date(latestOverrideEvent.createdAt).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.
                      </div>
                    )}
                    {hasManualBalanceOnSelectedDay && (
                      <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid color-mix(in srgb, var(--border) 32%, transparent)', color: 'var(--text2)', fontSize: 11, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <span>Ledger calculation: <strong style={{ color: 'var(--text)' }}>{balanceMoney(selectedDayAutoBalance)}</strong></span>
                        <span style={{ color: 'var(--text3)' }}>·</span>
                        <span>Adjustment: <strong style={{ color: selectedDayBalance - selectedDayAutoBalance >= 0 ? 'var(--accent)' : 'var(--red)' }}>{selectedDayBalance - selectedDayAutoBalance >= 0 ? '+' : ''}{balanceMoney(selectedDayBalance - selectedDayAutoBalance)}</strong></span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <label className={calStyles.dayBalanceField}>
                    <span className={calStyles.dayBalanceLabel}>Day opening balance for {selected}</span>
                    <div className={calStyles.dayBalanceInputWrap}>
                      <span>{s}</span>
                      <input
                        type="number"
                        step="0.01"
                        inputMode="decimal"
                        autoFocus
                        value={dayBalanceDraft}
                        onChange={event => setDayBalanceDraft(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === 'Enter') handleSaveDayBalance()
                          if (event.key === 'Escape') closeDayBalanceEditor()
                        }}
                        placeholder="0.00"
                        disabled={dayBalanceSaving}
                      />
                    </div>
                  </label>
                  <div className={calStyles.dayBalanceMeta}>
                    This pins the calendar opening balance for this day and recalculates later days from here. It does not edit individual account balances.
                  </div>
                  <div className={calStyles.dayBalanceActions}>
                    <Button type="button" variant="ghost" onClick={closeDayBalanceEditor} disabled={dayBalanceSaving}>
                      Cancel
                    </Button>
                    {hasManualBalanceOnSelectedDay && (
                      <Button type="button" variant="ghost" onClick={handleClearDayBalance} disabled={dayBalanceSaving}>
                        Clear
                      </Button>
                    )}
                    <Button type="button" variant="primary" onClick={handleSaveDayBalance} disabled={dayBalanceSaving}>
                      {dayBalanceSaving ? 'Saving...' : 'Save'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className={calStyles.dayPanelBody}>

            {(unpaidBillsByDateKey[selected] || []).length > 0 && (
              <div className={calStyles.daySection}>
                <div className={calStyles.daySectionHeader}>
                  <div className={calStyles.daySectionLabel} style={{ color: 'var(--amber)' }}>Unpaid Bills Due</div>
                  <div className={calStyles.daySectionCount}>{(unpaidBillsByDateKey[selected] || []).length}</div>
                </div>
                {(unpaidBillsByDateKey[selected] || []).map((bill, index) => (
                  <div
                    key={bill._id}
                    className={`${calStyles.txRow} ${calStyles.dayTxRowStaggered} ${calStyles.txRowUnpaid}`}
                    style={{ animationDelay: `${index * 40}ms` }}
                  >
                    <div className={calStyles.txLeft}>
                      <div className={calStyles.txIcon} style={{ background: 'var(--amber-dim)', color: 'var(--amber)' }}>📄</div>
                      <div className={calStyles.txInfoBlock}>
                        <div className={calStyles.txDesc}>
                          {bill.name}
                          <span className={calStyles.projBadge} style={{ background: 'var(--amber-dim)', color: 'var(--amber)', borderColor: 'rgba(255,179,71,0.3)' }}>bill</span>
                        </div>
                        <div className={calStyles.txMeta}>
                          {bill.cat || 'Bills'}
                          <span className={`${calStyles.statusBadge} ${calStyles.statusUnpaid}`}>Unpaid</span>
                        </div>
                      </div>
                    </div>
                    <div className={calStyles.txRight}>
                      <div className={`${calStyles.txAmount} ${privacyMode ? calStyles.privacyValueInline : ''}`} style={{ color: privacyMode ? 'var(--text3)' : 'var(--amber)' }}>
                        {privacyMode ? 'Hidden' : `−${fmt(bill.amount, s)}`}
                      </div>
                      <div className={calStyles.projectedActionStack}>
                        <div className={calStyles.projectedActionRowPrimary}>
                          <button
                            type="button"
                            className={`${calStyles.logBtn} ${calStyles.primaryProjectedBtn}`}
                            onClick={() => onPayBill?.(bill._id)}
                            aria-label={`Pay bill ${bill.name} now`}
                            style={{ background: 'var(--amber)', borderColor: 'var(--amber)', color: '#fff' }}
                          >
                            Pay now
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedIncome.length > 0 && (
              <div className={calStyles.daySection}>
                <div className={calStyles.daySectionHeader}>
                  <div className={calStyles.daySectionLabel} style={{ color: 'var(--income-ink)' }}>Income</div>
                  <div className={calStyles.daySectionCount}>{selectedIncome.length}</div>
                </div>
                {selectedIncome.map((tx, index) => (
                  <DayTxRow
                    key={tx._id}
                    t={tx}
                    s={s}
                    privacyMode={privacyMode}
                    onEdit={openEdit}
                    onDelete={handleDelete}
                    onTogglePaymentStatus={handleTogglePaymentStatus}
                    onSettleProjectedNow={handleSettleProjectedNow}
                    onOpenRecurringDateEditor={openRecurringDateEditor}
                    onLogProjected={handleLogProjected}
                    onEditRecurrence={handleEditRecurrence}
                    recurringActionPending={Boolean(pendingRecurringActions[getRecurringActionKey(tx)])}
                    locked={selectedDateLocked}
                    accountLabel={tx.accountId ? (accountLookup[tx.accountId]?.name || 'Missing account') : ''}
                    animationDelay={`${index * 40}ms`}
                  />
                ))}
              </div>
            )}

            {selectedExpenses.length > 0 && (
              <div className={calStyles.daySection}>
                <div className={calStyles.daySectionHeader}>
                  <div className={calStyles.daySectionLabel} style={{ color: 'var(--red)' }}>Expenses</div>
                  <div className={calStyles.daySectionCount}>{selectedExpenses.length}</div>
                </div>
                {selectedExpenses.map((tx, index) => (
                  <DayTxRow
                    key={tx._id}
                    t={tx}
                    s={s}
                    privacyMode={privacyMode}
                    onEdit={openEdit}
                    onDelete={handleDelete}
                    onTogglePaymentStatus={handleTogglePaymentStatus}
                    onSettleProjectedNow={handleSettleProjectedNow}
                    onOpenRecurringDateEditor={openRecurringDateEditor}
                    onLogProjected={handleLogProjected}
                    onEditRecurrence={handleEditRecurrence}
                    recurringActionPending={Boolean(pendingRecurringActions[getRecurringActionKey(tx)])}
                    locked={selectedDateLocked}
                    accountLabel={tx.accountId ? (accountLookup[tx.accountId]?.name || 'Missing account') : ''}
                    animationDelay={`${(selectedIncome.length + index) * 40}ms`}
                  />
                ))}
              </div>
            )}

            {selectedStatementDebts.length > 0 && (
              <div className={calStyles.daySection}>
                <div className={calStyles.daySectionHeader}>
                  <div className={calStyles.daySectionLabel} style={{ color: 'var(--text2)' }}>Statement Closes</div>
                  <div className={calStyles.daySectionCount}>{selectedStatementDebts.length}</div>
                </div>
                {selectedStatementDebts.map((debt) => (
                  <div key={`stmt-${debt._id}`} className={calStyles.debtRow}>
                    <div className={calStyles.debtRowMain}>
                      <span className={calStyles.debtRowName}>{debt.name}</span>
                      <span className={calStyles.debtRowMeta}>Day {debt.statementDate}</span>
                    </div>
                    <div className={calStyles.debtRowAmounts}>
                      <span className={calStyles.debtRowBalance}>{privacyMode ? 'Hidden' : fmt(debt.balance || 0, s)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedDueDebts.length > 0 && (
              <div className={calStyles.daySection}>
                <div className={calStyles.daySectionHeader}>
                  <div className={calStyles.daySectionLabel} style={{ color: 'var(--amber)' }}>Debt Due</div>
                  <div className={calStyles.daySectionCount}>{selectedDueDebts.length}</div>
                </div>
                {selectedDueDebts.map((debt) => {
                  const cashAccounts = data.accounts || []
                  const totalCash = cashAccounts
                    .filter(a => String(a.type || '').toLowerCase() !== 'credit card')
                    .reduce((sum, a) => sum + (Number(a.balance) || 0), 0)

                  const minAmount = debt.minPayment || 0
                  const statementAmount = debt.balance || 0
                  
                  const isMinOverdraft = totalCash < minAmount
                  const isFullOverdraft = totalCash < statementAmount

                  return (
                    <div key={`due-${debt._id}`} className={calStyles.debtRow} style={{ flexDirection: 'column', gap: '8px', alignItems: 'stretch' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div className={calStyles.debtRowMain}>
                          <span className={calStyles.debtRowName}>{debt.name}</span>
                          <span className={calStyles.debtRowMeta}>Due {debt.dueDate ? `Day ${debt.dueDate}` : '—'}</span>
                        </div>
                        <div className={calStyles.debtRowAmounts}>
                          <span className={calStyles.debtRowBalance}>{privacyMode ? 'Hidden' : fmt(debt.balance || 0, s)}</span>
                          {debt.minPayment > 0 && (
                            <span className={calStyles.debtRowMin}>{privacyMode ? 'Hidden' : `Min ${fmt(debt.minPayment, s)}`}</span>
                          )}
                        </div>
                      </div>
                      
                      {debt.balance > 0 && (
                        <div style={{ background: 'var(--bg2)', padding: '10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '0.8rem', marginTop: '4px' }}>
                          <div style={{ fontWeight: 'bold', marginBottom: '6px', color: 'var(--text2)' }}>Payment Recommendations</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span>1. Pay Minimum:</span>
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                <span style={{ color: isMinOverdraft ? 'var(--red)' : 'var(--accent)', fontWeight: 'bold' }}>
                                  {privacyMode ? 'Hidden' : fmt(minAmount, s)}
                                </span>
                                {debt.accountId && minAmount > 0 && (
                                  <Button size="small" variant="ghost" onClick={() => handleFastPayDebt(debt, minAmount, selected)}>Pay now</Button>
                                )}
                              </div>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                              <span>2. Pay Full Balance:</span>
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                <span style={{ color: isFullOverdraft ? 'var(--red)' : 'var(--accent)', fontWeight: 'bold' }}>
                                  {privacyMode ? 'Hidden' : fmt(statementAmount, s)}
                                </span>
                                {debt.accountId && statementAmount > 0 && (
                                  <Button size="small" variant="ghost" onClick={() => handleFastPayDebt(debt, statementAmount, selected)}>Pay now</Button>
                                )}
                              </div>
                            </div>
                          </div>
                          {(isMinOverdraft || isFullOverdraft) && (
                            <div style={{ marginTop: '8px', color: 'var(--red)', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '4px', borderTop: '1px solid var(--border)', paddingTop: '6px' }}>
                              <span>⚠️ {isMinOverdraft ? 'Low Cash: Risk of Overdraft even on Minimum!' : 'Risk of Overdraft on Full Balance payment!'}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {selectedTransfers.length > 0 && (
              <div className={calStyles.daySection}>
                <div className={calStyles.daySectionHeader}>
                  <div className={calStyles.daySectionLabel} style={{ color: 'var(--blue)' }}>Transfers</div>
                  <div className={calStyles.daySectionCount}>{selectedTransfers.length}</div>
                </div>
                {selectedTransfers.map((tx) => (
                  <div key={tx._id} className={calStyles.debtRow}>
                    <div className={calStyles.debtRowMain}>
                      <span className={calStyles.debtRowName}>{tx.desc || 'Transfer'}</span>
                      <span className={calStyles.debtRowMeta}>{tx.fromGoalName || tx.fromAccountName || 'Cash'} → {tx.toGoalName || tx.toAccountName || 'Bank'}</span>
                    </div>
                    <div className={calStyles.debtRowAmounts}>
                      <span className={calStyles.debtRowBalance} style={{ color: 'var(--blue)' }}>
                        {privacyMode ? 'Hidden' : fmt(tx.amount || 0, s)}
                      </span>
                      <button
                        type="button"
                        className={calStyles.delBtnSm}
                        onClick={() => handleDeleteTransfer(tx)}
                        aria-label={`Delete transfer ${tx.desc}`}
                        disabled={selectedDateLocked}
                        style={{ marginTop: '4px', padding: '0 6px', minHeight: '22px', fontSize: '10px' }}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedIncome.length === 0 && selectedExpenses.length === 0 && selectedTransfers.length === 0 && selectedDueDebts.length === 0 && selectedStatementDebts.length === 0 && (
              <EmptyState
                compact
                description="No entries on this day yet."
                action={
                  <button
                    type="button"
                    onClick={() => openComposer('expense')}
                    style={{
                      background: 'color-mix(in srgb, var(--accent) 12%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
                      color: 'var(--text)',
                      borderRadius: '999px',
                      padding: '4px 12px',
                      fontSize: 'var(--type-caption)',
                      fontWeight: 600,
                      cursor: 'pointer',
                      marginTop: '8px'
                    }}
                  >
                    + Add Transaction
                  </button>
                }
              />
            )}

            

            {!editingDayBalance && (
              <div className={calStyles.daySystemNote}>
                Forecast rows are upcoming recurring items. Paid linked entries update account balances.
              </div>
            )}

            {goalsList.length > 0 && (
              <details className={calStyles.goalDisclosure}>
                <summary className={calStyles.goalDisclosureSummary}>
                  <span>Savings goals</span>
                  <span className={calStyles.goalDisclosureCount}>{goalsList.length}</span>
                </summary>
                <div className={calStyles.goalDisclosureBody}>
                  {goalsList.map(goal => {
                    const pct = Math.min(100, Math.round(((goal.current || 0) / (goal.target || 1)) * 100))
                    const isEditing = editGoalId === goal._id

                    return (
                      <div key={goal._id} style={{ marginBottom: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                          <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>{goal.name}</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--accent)' }}>{money(goal.current || 0)}</span>
                            <span style={{ fontSize: 11, color: 'var(--text3)' }}>/ {money(goal.target)}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditGoalId(isEditing ? null : goal._id)
                                setGoalInput(String(goal.current || 0))
                              }}
                              style={{ background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text2)', borderRadius: 'var(--radius-sm)', padding: '2px 8px', fontSize: 11, cursor: 'pointer', fontFamily: 'var(--font-body)' }}
                            >
                              {isEditing ? 'Cancel' : 'Edit'}
                            </button>
                          </div>
                        </div>
                        <div style={{ height: 5, background: 'var(--surface3)', borderRadius: 3, overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${pct}%`, background: pct >= 80 ? 'var(--amber)' : 'var(--accent)', borderRadius: 3, transition: 'width 0.4s' }} />
                        </div>
                        {isEditing && (
                          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                            <input
                              type="number"
                              min={Math.max(0, Number(goal.pocketBalance) || 0)}
                              step="any"
                              aria-label="Updated saved total"
                              value={goalInput}
                              onChange={event => setGoalInput(event.target.value)}
                              placeholder="Updated saved total"
                              style={{ flex: 1, padding: '6px 10px', background: 'var(--surface2)', border: '1px solid var(--accent)', borderRadius: 'var(--radius-sm)', color: 'var(--text)', fontSize: 16, outline: 'none', fontFamily: 'var(--font-body)' }}
                            />
                            <button type="button" onClick={() => handleGoalUpdate(goal)} style={{ padding: '6px 12px', background: 'var(--accent)', color: '#0a0a0f', border: 'none', borderRadius: 'var(--radius-sm)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Save</button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </details>
            )}
          </div>
        </>
      ) : (
        <div className={calStyles.outlookContainer}>
          <div className={calStyles.outlookHeader}>
            <div className={calStyles.outlookKicker}>Month Outlook</div>
            <h3 id="calendar-day-panel-title" className={calStyles.outlookTitle}>{label}</h3>
            <p className={calStyles.outlookSubtitle}>Month-wide totals and dates to review. Future balances are estimates.</p>
          </div>

          <div className={calStyles.outlookRadarGrid}>
            <div className={calStyles.outlookRadarCard}>
              <span className={calStyles.outlookRadarLabel}>Current Debts</span>
              <strong className={calStyles.outlookRadarValue} style={{ color: !privacyMode && totalDebts > 0 ? 'var(--red)' : 'var(--text)' }}>
                {balanceMoney(totalDebts)}
              </strong>
              <span className={calStyles.outlookRadarSub}>
                Total Outstanding
              </span>
            </div>

            <div className={calStyles.outlookRadarCard}>
              <span className={calStyles.outlookRadarLabel}>Highest {decision.metric.toLowerCase()}</span>
              <strong className={calStyles.outlookRadarValue} style={{ color: privacyMode ? 'var(--text)' : 'var(--accent)' }}>
                {balanceMoney(lowestBalanceDip.peakVal)}
              </strong>
              <span className={calStyles.outlookRadarSub}>
                {privacyMode ? 'Hidden' : lowestBalanceDip.peakDate ? formatBalanceDate(lowestBalanceDip.peakDate) : '—'}
              </span>
            </div>
          </div>

          <div style={{ display: 'grid', gap: '8px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: 'var(--surface2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}>
              <span style={{ fontSize: '12px', color: 'var(--text2)' }}>Total Income</span>
              <strong style={{ fontSize: '13px', color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>{privacyMode ? 'Hidden' : '+' + money(monthSummaryTotals.totalInc)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: 'var(--surface2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}>
              <span style={{ fontSize: '12px', color: 'var(--text2)' }}>Total Expenses</span>
              <strong style={{ fontSize: '13px', color: 'var(--red)', fontFamily: 'var(--font-mono)' }}>{privacyMode ? 'Hidden' : '−' + money(monthSummaryTotals.totalExp)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: 'var(--surface2)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)' }}>
              <span style={{ fontSize: '12px', color: 'var(--text2)' }}>Net Cashflow</span>
              <strong style={{ fontSize: '13px', color: privacyMode ? 'var(--text)' : monthSummaryTotals.net >= 0 ? 'var(--accent)' : 'var(--red)', fontFamily: 'var(--font-mono)' }}>
                {privacyMode ? balanceMoney(monthSummaryTotals.net) : (monthSummaryTotals.net >= 0 ? '+' : '') + money(monthSummaryTotals.net)}
              </strong>
            </div>
          </div>

          {upcomingMonthDeadlines.length > 0 && (
            <div className={calStyles.outlookDeadlinesSection}>
              <div className={calStyles.outlookDeadlinesHeader}>
                <span className={calStyles.outlookDeadlinesLabel}>Bill and debt dates this month</span>
                <span className={calStyles.outlookDeadlinesCount}>{upcomingMonthDeadlines.length}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {upcomingMonthDeadlines.slice(0, 4).map(item => (
                  <div key={item.id} className={calStyles.outlookDeadlineCard}>
                    <div className={calStyles.outlookDeadlineLeft}>
                      <div className={calStyles.outlookDeadlineName}>{item.name}</div>
                      <div className={calStyles.outlookDeadlineMeta}>
                        <span>{formatBalanceDate(item.date)}</span>
                        <span>·</span>
                        <span>{item.cat}</span>
                      </div>
                    </div>
                    <div className={calStyles.outlookDeadlineRight}>
                      <span className={calStyles.outlookDeadlineAmount}>{privacyMode ? 'Hidden' : item.type === 'bill' ? '−' + fmt(item.amount, s) : 'Debt balance: ' + fmt(item.amount, s)}</span>
                      {item.type === 'bill' && onPayBill ? (
                        <button
                          type="button"
                          className={calStyles.outlookPayBtn}
                          onClick={() => onPayBill(item.billId)}
                          aria-label={`Pay ${item.name} now`}
                        >
                          Pay
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={calStyles.outlookPayBtn}
                          style={{ background: 'var(--surface3)', color: 'var(--text)' }}
                          onClick={() => {
                            playTick()
                            setSelected(item.date)
                          }}
                          aria-label={`View date ${item.date}`}
                        >
                          View
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <Button
            type="button"
            variant="primary"
            fullWidth
            onClick={jumpToToday}
            style={{ marginTop: 'auto' }}
          >
            📅 Select Today ({formatDisplayDate(todayStr)}) <kbd style={{ marginLeft: 6, opacity: 0.6, fontSize: 10, padding: '1px 5px', borderRadius: 4, background: 'rgba(0,0,0,0.2)' }}>T</kbd>
          </Button>
        </div>
      )}
    </section>
  );

  return (
    <div className={`${styles.page} ${calStyles.page}`}>
      <input ref={focusProxyRef} type="text" inputMode="decimal" style={{ opacity: 0, position: 'fixed', top: 0, left: 0, width: 1, height: 1, pointerEvents: 'none' }} aria-hidden="true" tabIndex={-1} />
      {entryFeedback && (
        <div className={`${styles.card} ${calStyles.feedbackBanner} ${calStyles.feedbackDock}`} style={{ '--feedback-tone': entryFeedback.tone }}>
          <div className={calStyles.feedbackEyebrow}>{entryFeedback.eyebrow || 'Entry saved'}</div>
          <div className={calStyles.feedbackTitle}>{entryFeedback.title}</div>
          <div className={calStyles.feedbackBody}>{entryFeedback.body}</div>
        </div>
      )}

      <div id="buhay-calendar" className={calStyles.calendarCard}>
        <div className={calStyles.calHeader}>
          <div className={calStyles.calHeaderTop}>
            <div className={calStyles.nav}>
              <button type="button" className={calStyles.navBtn} onClick={prev} aria-label="Previous month">‹</button>
              <label className={calStyles.monthJumpWrap} aria-label={`Jump to another date. Currently showing ${label}.`}>
                <span className={calStyles.monthLabel} id="calendar-month-label">{label} ▾</span>
                <input
                  type="date"
                  className={calStyles.monthJumpInput}
                  value={selected || balanceFocusDate || todayStr}
                  onChange={handleJumpToDate}
                  aria-label="Jump to any date"
                />
              </label>
              <button type="button" className={calStyles.navBtn} onClick={next} aria-label="Next month">›</button>
              <button type="button" className={calStyles.todayNavBtn} onClick={jumpToToday} title="Jump to today (Shortcut: T)">
                Today
              </button>
            </div>

            <div className={calStyles.viewToggleWrap}>
              <button 
                type="button"
                className={`${calStyles.viewToggleBtn} ${calendarViewMode === 'cash' ? calStyles.viewToggleActive : ''}`}
                aria-pressed={calendarViewMode === 'cash'}
                onClick={() => setCalendarViewMode('cash')}
              >Cash</button>
              <button 
                type="button"
                className={`${calStyles.viewToggleBtn} ${calendarViewMode === 'netWorth' ? calStyles.viewToggleActive : ''}`}
                aria-pressed={calendarViewMode === 'netWorth'}
                onClick={() => setCalendarViewMode('netWorth')}
              >Net Worth</button>
            </div>
          </div>

          <section className={calStyles.cashDecisionStrip} aria-label="Calendar balance overview">
            <div className={calStyles.cashDecisionPrimary}>
              <span className={calStyles.cashDecisionLabel}>{decision.metric} · {decision.focusStatus}</span>
              <strong className={calStyles.cashDecisionValue}>{balanceMoney(balanceFocusValue)}</strong>
              <span className={calStyles.cashDecisionDetail}>{formatBalanceDate(balanceFocusDate)}{balanceFocusDate > todayStr ? ' · Includes scheduled entries' : ''}</span>
            </div>
            <div className={calStyles.cashDecisionSecondary}>
              <span className={calStyles.cashDecisionLabel}>Month low · {decision.metric.toLowerCase()}</span>
              <strong className={`${calStyles.cashDecisionSmallValue} ${!privacyMode && lowestBalanceDip.minVal < 0 ? calStyles.cashDecisionDanger : ''}`}>
                {balanceMoney(lowestBalanceDip.minVal)}
              </strong>
              <span className={calStyles.cashDecisionDetail}>
                {privacyMode ? 'Hidden' : decision.minimumDate ? `${formatBalanceDate(decision.minimumDate)} · ${decision.minimumStatus}` : 'No date'}
              </span>
            </div>
            <div className={calStyles.cashDecisionSecondary}>
              <span className={calStyles.cashDecisionLabel}>Next bill or debt date</span>
              <strong className={calStyles.cashDecisionSmallValue}>
                {privacyMode ? 'Hidden' : decision.nextDeadline ? formatBalanceDate(decision.nextDeadline.date) : 'None upcoming'}
              </strong>
              <span className={calStyles.cashDecisionDetail}>
                {privacyMode ? 'Hidden' : decision.nextDeadline ? decision.nextDeadline.name : 'In shown month'}
              </span>
            </div>
          </section>

        </div>

        <div className={calStyles.monthBoard}>
          <div className={calStyles.calendarMain}>
          <div className={calStyles.calendarLayoutBar}>
            <div className={calStyles.calendarLayouts} role="group" aria-label="Calendar layout">
              <button type="button" aria-pressed={calendarLayout === 'grid'} onClick={() => setCalendarLayout('grid')}>Month grid</button>
              <button type="button" aria-pressed={calendarLayout === 'agenda'} onClick={() => setCalendarLayout('agenda')}>Day list</button>
            </div>
            <span className={calStyles.calendarLayoutHint}>Select a day to view details</span>
          </div>
          <div className={calStyles.dayNames} hidden={calendarLayout === 'agenda'}>
            {['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((day, index) => <div key={index} className={calStyles.dayName}>{day}</div>)}
          </div>

          <div
            key={`${year}-${month}`}
            className={`${calStyles.grid} ${calStyles.gridAnimated} ${calendarLayout === 'agenda' ? calStyles.agendaGrid : ''}`}
            aria-label={`${label} calendar`}
            onTouchStart={handleGridTouchStart}
            onTouchEnd={handleGridTouchEnd}
          >
            {Array.from({ length: firstDay }, (_, index) => (
              <div key={`p${index}`} className={`${calStyles.cell} ${calStyles.otherMonth}`} aria-hidden="true">
                <div className={calStyles.dateNum}>{prevDays - firstDay + 1 + index}</div>
              </div>
            ))}
            {Array.from({ length: daysInMonth }, (_, index) => {
              const day = index + 1
              const ds = dateStr(day)
              const { income, expenses, transfers } = getDayData(day)
              const hasIncome = income.length > 0
              const hasExpense = expenses.length > 0
              const hasTransfer = transfers.length > 0
              const hasManualBalance = Object.prototype.hasOwnProperty.call(balanceOverrides, ds)
              const isSelected = selected === ds
              const isToday = ds === todayStr
              const baseValue = getCalendarCashBalance({
                targetDate: ds,
                todayDate: todayStr,
                forecastMap,
                accounts: accountList,
                transfers: transferList,
                income: incomeList,
                expenses: expenseList,
                balanceOverrides: effectiveBalanceOverrides,
              })
              const cellTotalDebts = calendarViewMode === 'netWorth' ? getBuhayTotalDebts(accountList, data?.debts, ds, incomeList, expenseList) : 0
              const displayValue = calendarViewMode === 'netWorth' ? (baseValue + totalCryptoAssets - cellTotalDebts) : baseValue

              
              const dayDueDebts = dueDebtsByDateKey[ds] || []
              const dayStatementDebts = statementDebtsByDateKey[ds] || []
              const hasUnpaidBill = (unpaidBillsByDateKey[ds] || []).length > 0
              const dayAriaLabel = describeCalendarDay({ ds, balanceLabel: privacyMode ? 'Balance hidden' : `${calendarViewMode === 'netWorth' ? 'Estimated net worth' : ds >= todayStr ? 'Estimated closing balance' : 'Closing balance'} ${formatRoundedBalance(displayValue, s)}`, hasIncome, hasExpense, hasTransfer, hasUnpaidBill, hasDebtDue: dayDueDebts.length > 0, hasStatement: dayStatementDebts.length > 0, hasManualBalance, isToday, isSelected })
              const isDangerDay = !privacyMode && displayValue < 0
              const isLowestDip = !privacyMode && ds === lowestBalanceDip.minDate && !isDangerDay
              return (
                <button
                  type="button"
                  key={day}
                  className={`${calStyles.cell} ${isToday ? calStyles.today : ''} ${isSelected ? calStyles.selectedCell : ''} ${isDangerDay ? calStyles.cellDanger : ''} ${isLowestDip ? calStyles.cellLowestDip : ''}`}
                  onClick={event => handleDayCellClick(ds, event.currentTarget)}
                  aria-pressed={isSelected}
                  aria-label={dayAriaLabel}
                >
                  <div className={calStyles.cellAlerts}>
                    {hasUnpaidBill && (
                      <div className={calStyles.cellDueBadge} title="Unpaid bill due" />
                    )}
                    {dayDueDebts.map(debt => (
                      <div 
                        key={debt._id} 
                        className={calStyles.debtDueAlert} 
                        style={{ background: debt.color || 'var(--amber)' }}
                        title={privacyMode ? 'Payment due' : `Payment due: ${debt.name}`}
                      />
                    ))}
                    {dayStatementDebts.map(debt => (
                      <svg 
                        key={debt._id} 
                        className={calStyles.debtStatementAlert} 
                        style={{ color: debt.color || 'var(--text3)' }} 
                        title={privacyMode ? 'Statement closes' : `Statement closes: ${debt.name}`}
                        viewBox="0 0 24 24" 
                        fill="none" 
                        stroke="currentColor" 
                        strokeWidth="3"
                      >
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <line x1="7" y1="8" x2="17" y2="8" />
                        <line x1="7" y1="12" x2="13" y2="12" />
                      </svg>
                    ))}
                  </div>

                  <div className={calStyles.cellTop}>
                    <span className={`${calStyles.dateNum} ${isToday ? calStyles.todayDateBadge : ''}`}>{day}</span>
                    {calendarLayout === 'agenda' && <span className={calStyles.agendaWeekday}>{new Date(`${ds}T00:00:00`).toLocaleDateString('en-PH', { weekday: 'short' })}</span>}
                    {hasManualBalance && <div className={calStyles.manualBalancePin} title="Manual balance override" />}
                  </div>

                  {(hasIncome || hasExpense || hasTransfer) ? (
                    <div className={calStyles.activityDots}>
                      {hasIncome && <div className={calStyles.activityDotInc} title="Income" />}
                      {hasExpense && <div className={calStyles.activityDotExp} title="Expense" />}
                      {hasTransfer && <div className={calStyles.activityDotTrsf} title="Transfer" />}
                    </div>
                  ) : (
                    <div className={calStyles.activityDotsSpacer} />
                  )}

                  {calendarLayout === 'agenda' && <span className={calStyles.agendaEvents}>{[hasIncome && 'Income', hasExpense && 'Expense', hasTransfer && 'Transfer', hasUnpaidBill && 'Unpaid bill', dayDueDebts.length > 0 && 'Debt due', dayStatementDebts.length > 0 && 'Statement', privacyMode && 'Balance hidden'].filter(Boolean).join(' · ') || 'No events'}</span>}
                  {!privacyMode && forecastMap[ds] && (
                    <div
                      className={calStyles.cellBalance}
                      title={formatRoundedBalance(displayValue, s)}
                    >
                      {calendarLayout === 'agenda' ? formatRoundedBalance(displayValue, s) : <><span className={calStyles.balanceCurrency}>{s}</span>{compactCalendarAmount(displayValue)}</>}
                    </div>
                  )}
                </button>
              )
            })}
            {Array.from({ length: trailingDayCount }, (_, index) => (
              <div key={`n${index}`} className={`${calStyles.cell} ${calStyles.otherMonth}`} aria-hidden="true">
                <div className={calStyles.dateNum}>{index + 1}</div>
              </div>
            ))}
          </div>
          <div className={calStyles.calendarEventLegend} aria-label="Calendar activity legend">
            <span><i className={calStyles.activityDotInc} />Income</span><span><i className={calStyles.activityDotExp} />Expense</span><span><i className={calStyles.activityDotTrsf} />Transfer</span><span><i className={calStyles.cellDueBadge} aria-hidden="true" />Unpaid bill</span><span><i className={calStyles.debtDueAlert} aria-hidden="true" />Debt due</span><span>▤ Statement</span>
          </div>
          </div>
          {!isMobile && renderedDayPanel}
        </div>

        {isMobile && selected && typeof document !== 'undefined' && (
          <ModalShell
            isOpen={isMobile && !!selected}
            onClose={closeSelectedDay}
            overlayClassName={calStyles.daySheetOverlay}
            className={calStyles.daySheet}
            ariaLabel="Selected day details"
            returnFocusRef={selectedDayReturnFocusRef}
          >
            {renderedDayPanel}
          </ModalShell>
        )}


      </div>

      {/* MONTHLY SCHEDULE & UPCOMING EVENTS FEED */}
      <div className={calStyles.scheduleCard}>
        <div className={calStyles.scheduleHeader}>
          <div className={calStyles.scheduleHeaderLeft}>
            <div className={calStyles.scheduleKicker}>Upcoming activity</div>
            <div className={calStyles.scheduleTitleRow}>
              <h3 className={calStyles.scheduleTitle}>
                Monthly Schedule & Upcoming Events
              </h3>
              <span className={calStyles.scheduleCountBadge}>
                {monthScheduleFeed.days.reduce((s, g) => s + g.entries.length, 0)} events
              </span>
            </div>
            <p className={calStyles.scheduleSubtitle}>
              All scheduled cashflow, bills, salaries, and credit deadlines for {label}.
            </p>
          </div>

          <div className={calStyles.scheduleHeaderRight}>
            {monthScheduleFeed.isCurrentMonth && (
              <div className={calStyles.scopeToggleGroup}>
                <button
                  type="button"
                  className={`${calStyles.scopeToggleBtn} ${scheduleScope === 'upcoming' ? calStyles.scopeToggleActive : ''}`}
                  onClick={() => { playTick(); setScheduleScope('upcoming'); }}
                >
                  Upcoming Only
                </button>
                <button
                  type="button"
                  className={`${calStyles.scopeToggleBtn} ${scheduleScope === 'all' ? calStyles.scopeToggleActive : ''}`}
                  onClick={() => { playTick(); setScheduleScope('all'); }}
                >
                  All Month ({monthScheduleFeed.counts.all})
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className={calStyles.scheduleFilterBar}>
          <button
            type="button"
            className={`${calStyles.filterPill} ${scheduleCategory === 'all' ? calStyles.filterPillActive : ''}`}
            onClick={() => { playTick(); setScheduleCategory('all'); }}
          >
            All <span className={calStyles.pillCount}>{monthScheduleFeed.counts.all}</span>
          </button>
          <button
            type="button"
            className={`${calStyles.filterPill} ${scheduleCategory === 'income' ? calStyles.filterPillActive : ''}`}
            onClick={() => { playTick(); setScheduleCategory('income'); }}
          >
            💰 Income <span className={calStyles.pillCount}>{monthScheduleFeed.counts.income}</span>
          </button>
          <button
            type="button"
            className={`${calStyles.filterPill} ${scheduleCategory === 'bills' ? calStyles.filterPillActive : ''}`}
            onClick={() => { playTick(); setScheduleCategory('bills'); }}
          >
            Bills <span className={calStyles.pillCount}>{monthScheduleFeed.counts.bills}</span>
          </button>
          <button
            type="button"
            className={`${calStyles.filterPill} ${scheduleCategory === 'debts' ? calStyles.filterPillActive : ''}`}
            onClick={() => { playTick(); setScheduleCategory('debts'); }}
          >
            Credit &amp; Loans <span className={calStyles.pillCount}>{monthScheduleFeed.counts.debts}</span>
          </button>
          <button
            type="button"
            className={`${calStyles.filterPill} ${scheduleCategory === 'expenses' ? calStyles.filterPillActive : ''}`}
            onClick={() => { playTick(); setScheduleCategory('expenses'); }}
          >
            💸 Expenses <span className={calStyles.pillCount}>{monthScheduleFeed.counts.expenses}</span>
          </button>
          {monthScheduleFeed.counts.transfers > 0 && (
            <button
              type="button"
              className={`${calStyles.filterPill} ${scheduleCategory === 'transfers' ? calStyles.filterPillActive : ''}`}
              onClick={() => { playTick(); setScheduleCategory('transfers'); }}
            >
              ⇄ Transfers <span className={calStyles.pillCount}>{monthScheduleFeed.counts.transfers}</span>
            </button>
          )}
        </div>

        {/* Feed Body */}
        {monthScheduleFeed.days.length === 0 ? (
          <div className={calStyles.scheduleEmptyWrap}>
            <EmptyState
              compact
              description={`No scheduled events found for ${label} with current filters.`}
              action={
                <button
                  type="button"
                  onClick={() => {
                    playTick()
                    setScheduleScope('all')
                    setScheduleCategory('all')
                  }}
                  className={calStyles.emptyResetBtn}
                >
                  Reset Filters
                </button>
              }
            />
          </div>
        ) : (
          <div className={calStyles.scheduleTimeline}>
            {monthScheduleFeed.days.map(group => (
              <div key={group.dateKey} className={calStyles.scheduleDateGroup}>
                <button type="button" className={calStyles.scheduleDateGroupHeader} onClick={event => openScheduledDay(group.dateKey, event.currentTarget)} aria-label={`View ${group.dayLabel}, forecasted balance ${privacyMode ? 'hidden' : balanceMoney(group.dayBalance)}`}>
                  <span className={calStyles.dateGroupLeft}>
                    <span className={`${calStyles.dateGroupBadge} ${group.isToday ? calStyles.dateGroupBadgeToday : ''}`}>
                      {group.dayLabel}
                    </span>
                    {group.isToday && <span className={calStyles.todayPill}>Today</span>}
                  </span>

                  <span className={calStyles.dateGroupRight}>
                    <span className={calStyles.forecastedBalanceLabel}>
                      Forecasted Balance:
                    </span>
                    <strong
                      className={`${calStyles.forecastedBalanceVal} ${
                        privacyMode ? '' : group.dayBalance < 0
                          ? calStyles.balanceNegative
                          : group.dayBalance < 2000
                            ? calStyles.balanceWarning
                            : calStyles.balancePositive
                      }`}
                    >
                      {balanceMoney(group.dayBalance)}
                    </strong>
                  </span>
                </button>

                <div className={calStyles.scheduleItemList}>
                  {group.entries.map(item => (
                    <div
                      key={item.id}
                      className={`${calStyles.scheduleItemCard} ${
                        item.isPaid ? calStyles.itemCardPaid : ''
                      } ${item.type === 'income' ? calStyles.itemCardIncome : ''}`}
                    >
                      <button type="button" className={calStyles.itemCardMain} onClick={event => openScheduledDay(item.dateKey, event.currentTarget)} aria-label={`View ${item.title} on ${item.dateKey}, ${item.badgeText}, ${privacyMode ? 'amount hidden' : fmt(item.amount, s)}`}>
                        <span
                          className={calStyles.itemIconBox}
                          style={{
                            background:
                              item.type === 'income'
                                ? 'var(--accent-glow)'
                                : item.type === 'bill'
                                  ? 'var(--amber-dim)'
                                  : item.type === 'debt-due'
                                    ? 'var(--red-dim)'
                                    : item.type === 'debt-stmt'
                                      ? 'var(--purple-dim)'
                                      : 'var(--surface2)',
                            color:
                              item.type === 'income'
                                ? 'var(--income-ink)'
                                : item.type === 'bill'
                                  ? 'var(--amber)'
                                  : item.type === 'debt-due'
                                    ? 'var(--red)'
                                    : item.type === 'debt-stmt'
                                      ? 'var(--purple)'
                                      : 'var(--text)',
                          }}
                        >
                          {item.icon}
                        </span>

                        <span className={calStyles.itemContent}>
                          <span className={calStyles.itemTitleRow}>
                            <span className={calStyles.itemTitle}>{item.title}</span>
                            <span
                              className={`${calStyles.itemBadge} ${
                                item.isPaid
                                  ? calStyles.badgePaid
                                  : item.type === 'income'
                                    ? calStyles.badgeIncome
                                    : item.type === 'bill' || item.type === 'debt-due'
                                      ? calStyles.badgeDue
                                      : calStyles.badgeDim
                              }`}
                            >
                              {item.badgeText}
                            </span>
                          </span>
                          <span className={calStyles.itemSubRow}>
                            <span>{item.sub}</span>
                          </span>
                        </span>
                      </button>

                      <div className={calStyles.itemCardTrailing}>
                        <div
                          className={`${calStyles.itemAmount} ${
                            item.type === 'income'
                              ? calStyles.amountIncome
                              : item.type === 'debt-stmt'
                                ? calStyles.amountStmt
                                : calStyles.amountExpense
                          }`}
                        >
                          {item.type === 'income' ? '+' : item.type === 'debt-stmt' ? '' : '−'}
                          {privacyMode ? 'Hidden' : fmt(item.amount, s)}
                        </div>

                        {((item.type === 'bill' && !item.isPaid && onPayBill) ||
                          (item.type === 'debt-due' && !item.isPaid && item.debt?.accountId) ||
                          ((item.type === 'income' || item.type === 'expense') && item.isProjected)) && (
                          <div className={calStyles.itemActions}>
                            {item.type === 'bill' && !item.isPaid && onPayBill && (
                              <button
                                type="button"
                                className={calStyles.btnQuickAction} aria-label={`Pay ${item.title}`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onPayBill(item.billId)
                                }}
                              >
                                Pay
                              </button>
                            )}

                            {item.type === 'debt-due' && !item.isPaid && item.debt?.accountId && (
                              <button
                                type="button"
                                className={calStyles.btnQuickAction} aria-label={`Pay ${item.title}`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleFastPayDebt(item.debt, item.amount, item.dateKey)
                                }}
                              >
                                Pay
                              </button>
                            )}

                            {(item.type === 'income' || item.type === 'expense') && item.isProjected && (
                              <button
                                type="button"
                                className={calStyles.btnQuickActionSettle} aria-label={`Settle ${item.title}`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleSettleProjectedNow(item.tx)
                                }}
                              >
                                ✓ Settle
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {recurringDateTarget && typeof document !== 'undefined'
        ? createPortal(
          <div className={calStyles.modalOverlay} onClick={() => { if (!recurringDateSaving) closeRecurringDateEditor() }}>
            <div
              ref={recurringDateModalRef}
              tabIndex={-1}
              className={calStyles.modal}
              onClick={event => event.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="calendar-recurring-date-modal-title"
            >
              <div className={calStyles.modalHeader}>
                <div className={calStyles.modalTitle} id="calendar-recurring-date-modal-title">
                  {recurringDateTarget.type === 'income' ? 'Record recurring income' : 'Settle recurring cycle'}
                </div>
                <button type="button" onClick={() => closeRecurringDateEditor()} className={calStyles.modalClose} disabled={recurringDateSaving} aria-label="Close recurring date editor">✕</button>
              </div>

              <div className={calStyles.balanceImpactCard}>
                <div className={calStyles.balanceImpactGrid}>
                  <div className={calStyles.balanceImpactLabel}>Recurring item</div>
                  <div className={calStyles.balanceImpactValue}>{recurringDateTarget.desc || recurringDateTarget.cat || 'Recurring entry'}</div>
                  <div className={calStyles.balanceImpactLabel}>Scheduled cycle</div>
                  <div className={calStyles.balanceImpactValue}>{formatRecurringDateLabel(getRecurringOccurrenceKey(recurringDateTarget))}</div>
                  <div className={calStyles.balanceImpactLabel}>Account used</div>
                  <div className={`${calStyles.balanceImpactValue} ${calStyles.balanceImpactAccount}`}>
                    {recurringDateTarget.accountId
                      ? (accountLookup[recurringDateTarget.accountId]?.name || 'Linked account')
                      : 'Ledger only'}
                  </div>
                </div>
                <div className={calStyles.balanceImpactMeta}>
                  Choose the real payment date. Buhay will save the entry on that day and still settle the scheduled recurring cycle.
                </div>
              </div>

              <div className={styles.formGroup}>
                <label htmlFor="recurring-actual-date">Real {recurringDateTarget.type === 'income' ? 'received' : 'payment'} date</label>
                <input
                  id="recurring-actual-date"
                  type="date"
                  value={recurringDateDraft}
                  onChange={event => setRecurringDateDraft(event.target.value)}
                  disabled={recurringDateSaving}
                />
              </div>

              <div className={calStyles.modalActions}>
                <Button type="button" onClick={() => closeRecurringDateEditor()} variant="ghost" disabled={recurringDateSaving}>Cancel</Button>
                <Button
                  type="button"
                  onClick={handleSaveRecurringDate}
                  variant={recurringDateTarget.type === 'income' ? 'primary' : 'danger'}
                  disabled={recurringDateSaving || !normalizeDate(recurringDateDraft)}
                >
                  {recurringDateSaving
                    ? 'Saving...'
                    : recurringDateTarget.type === 'income'
                      ? 'Save income date'
                      : 'Save payment date'}
                </Button>
              </div>
            </div>
          </div>,
          document.body,
        )
        : null}

      <ModalShell isOpen={Boolean(debtPaymentDraft)} onClose={() => { if (!debtPaymentLock.current) setDebtPaymentDraft(null) }} ariaLabel="Review debt payment" overlayClassName={calStyles.modalOverlay} className={calStyles.modal} closeOnEscape={!debtPaymentSaving} closeOnBackdrop={!debtPaymentSaving}>
        {debtPaymentDraft && <>
          <h2>Record payment to {debtPaymentDraft.debt.name}</h2>
          <p>{privacyMode ? 'Amount hidden' : fmt(debtPaymentDraft.amount, s)} on {formatDisplayDate(debtPaymentDraft.date)}. This records a transfer in Buhay; no money is sent.</p>
          <div className={styles.formGroup}>
            <label htmlFor="calendar-debt-pay-account">Pay from account</label>
            <select id="calendar-debt-pay-account" value={debtPaymentDraft.fromAccountId} disabled={debtPaymentSaving} onChange={e => setDebtPaymentDraft(prev => ({ ...prev, fromAccountId: e.target.value }))}>
              <option value="">Choose account</option>
              {(data.accounts || []).filter(a => a._id !== debtPaymentDraft.debt.accountId && a.type !== 'Credit Card').map(a => <option value={a._id} key={a._id}>{a.name}</option>)}
            </select>
          </div>
          <div className={styles.formRow}>
            <Button variant="ghost" disabled={debtPaymentSaving} onClick={() => setDebtPaymentDraft(null)}>Cancel</Button>
            <Button variant="primary" disabled={debtPaymentSaving || !debtPaymentDraft.fromAccountId} onClick={commitFastPayDebt}>{debtPaymentSaving ? 'Recording…' : 'Record payment'}</Button>
          </div>
        </>}
      </ModalShell>

      <TransactionComposer
        showModal={showModal}
        formSaving={formSaving}
        closeTransactionEditor={closeTransactionEditor}
        transactionModalRef={transactionModalRef}
        editTx={editTx}
        isIncome={isIncome}
        selected={selected}
        selectedLabel={selected ? formatDisplayDate(selected) : ''}
        switchComposerType={switchComposerType}
        s={s}
        amountInputRef={amountInputRef}
        form={{ ...form, accountId: resolvedFormAccountId }}
        set={set}
        normalizeAmountInput={normalizeAmountInput}
        visibleQuickPresets={visibleQuickPresets}
        modalType={modalType}
        clearComposerPreset={clearComposerPreset}
        applyComposerPreset={applyComposerPreset}
        showPresetBrowser={showPresetBrowser}
        setShowPresetBrowser={setShowPresetBrowser}
        presetGroups={presetGroups}
        accountList={composerAccountList}
        isCurrentModalCreditCard={isCurrentModalCreditCard}
        calendarBillingCycleOptions={calendarBillingCycleOptions}
        selectedPreset={selectedPreset}
        cats={cats}
        applyComposerCategory={applyComposerCategory}
        subcats={subcats}
        applyComposerSubcategory={applyComposerSubcategory}
        RECUR_OPTIONS={RECUR_OPTIONS}
        formError={formError}
        formImpact={formImpact}
        handleSave={handleSave}
        handleDelete={handleDelete}
      />

    </div>
  )
}
