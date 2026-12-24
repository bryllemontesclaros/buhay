import { useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react'
import { fsAddTransaction } from '../lib/firestore'
import { createOfflineTransactionId, enqueueOfflineTransaction, processOfflineQueue } from '../lib/offlineQueue'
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
import { formatDisplayDate, RECUR_OPTIONS, today } from '../lib/utils'
import { getBillingCycleOptions } from '../lib/billingCycles'
import styles from './QuickAdd.module.css'

function normalizeAmountInput(value) {
  const cleaned = value.replace(/[^\d.]/g, '')
  if (!cleaned) return ''

  const parts = cleaned.split('.')
  const integerPart = (parts[0] || '0').replace(/^0+(?=\d)/, '') || '0'
  const decimalPart = parts.slice(1).join('').slice(0, 2)

  if (parts.length > 1 || cleaned.endsWith('.')) return `${integerPart}.${decimalPart}`
  return integerPart
}

function isRetryableNetworkError(error) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  const code = String(error?.code || '').toLowerCase()
  return ['unavailable', 'deadline-exceeded', 'network-request-failed'].some(value => code.endsWith(value))
}


export default function QuickAdd({ user, profile = {}, accounts = [], debts = [], symbol, onClose, onTypeChange, defaultType = 'expense', defaultDate, initialEntry = null }) {
  const s = symbol || '₱'
  const initialType = initialEntry?.type || defaultType
  const initialDraft = getDefaultTransactionDraft(initialType)
  const initialCat = initialEntry?.cat || ''
  const initialSubcat = initialEntry?.subcat || ''
  const initialMatchedPreset =
    getPresetByKey(initialType, initialEntry?.presetKey || '')
    || findPresetByLabel(initialType, initialEntry?.desc || '')
  const initialPresetKey = initialMatchedPreset && !initialMatchedPreset.isCustom && initialMatchedPreset.cat === initialCat && initialMatchedPreset.subcat === initialSubcat
    ? initialMatchedPreset.key
    : ''
  const initialDesc = initialEntry
    ? (initialEntry.desc || getSuggestedDescription(initialType, initialCat, initialSubcat, initialPresetKey))
    : initialDraft.desc
  const defaultAccountId = accounts[0]?._id || ''
  const [type, setType] = useState(initialType)
  const [amount, setAmount] = useState(initialEntry?.amount ? String(initialEntry.amount) : '')
  const [desc, setDesc] = useState(initialDesc)
  const [cat, setCat] = useState(initialCat)
  const [subcat, setSubcat] = useState(initialSubcat)
  const [presetKey, setPresetKey] = useState(initialPresetKey)
  const [descTouched, setDescTouched] = useState(Boolean(initialEntry?.desc))
  const [entryDate, setEntryDate] = useState(initialEntry?.date || defaultDate || today())
  const [recur, setRecur] = useState(initialEntry?.recur || '')
  const [accountId, setAccountId] = useState(initialEntry?.accountId || defaultAccountId)
  const [billingCycle, setBillingCycle] = useState(initialEntry?.billingCycle || 'auto')
  const [paymentStatus, setPaymentStatus] = useState(initialEntry?.paymentStatus || 'paid')
  const [showPresetBrowser, setShowPresetBrowser] = useState(Boolean(initialPresetKey))
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const isIncome = type === 'income'
  const selectedAccount = accounts.find(account => account._id === accountId) || null
  const isCreditCardAccount = selectedAccount?.type === 'Credit Card'
  const amountRef = useRef(null)
  const advancedRef = useRef(null)

  useLayoutEffect(() => {
    amountRef.current?.focus()
  }, [])

  const quickPresets = getQuickItems(type)
  const presetGroups = getPresetGroups(type)
  const categories = getTransactionCategories(type)
  const subcategories = getTransactionSubcategories(type, cat)
  const selectedPreset = getPresetByKey(type, presetKey)
  const visibleQuickPresets = useMemo(() => {
    if (showPresetBrowser) return quickPresets
    const limited = quickPresets.slice(0, 6)
    if (!presetKey || limited.some(item => item.key === presetKey)) return limited
    const selected = quickPresets.find(item => item.key === presetKey)
    return selected ? [...limited.slice(0, 5), selected] : limited
  }, [presetKey, quickPresets, showPresetBrowser])

  const billingCycleOptions = useMemo(() => {
    if (!isCreditCardAccount || !selectedAccount) return []
    return getBillingCycleOptions(selectedAccount, entryDate, today(), debts)
  }, [isCreditCardAccount, selectedAccount, entryDate, debts])


  useEffect(() => {
    processOfflineQueue(user?.uid, accounts)
  }, [user?.uid, accounts])

  useEffect(() => {
    if (!accountId && defaultAccountId) setAccountId(defaultAccountId)
  }, [accountId, defaultAccountId])

  useEffect(() => {
    onTypeChange?.(type)
  }, [onTypeChange, type])

  function clearPresetSelection(nextType = type, nextCat = 'Other', nextSubcat = 'Miscellaneous') {
    const resolvedCat = sanitizeTransactionCategory(nextType, nextCat)
    const resolvedSubcat = sanitizeTransactionSubcategory(nextType, resolvedCat, nextSubcat)
    setPresetKey('')
    setShowPresetBrowser(false)
    setCat(resolvedCat)
    setSubcat(resolvedSubcat)
    if (!descTouched) setDesc(getSuggestedDescription(nextType, resolvedCat, resolvedSubcat))
    setError('')
  }

  function applyPresetSelection(nextPresetKey) {
    const preset = getPresetByKey(type, nextPresetKey)
    if (!preset || preset.isCustom) {
      clearPresetSelection(type, 'Other', 'Miscellaneous')
      return
    }
    setShowPresetBrowser(false)
    setPresetKey(preset.key)
    setCat(preset.cat)
    setSubcat(preset.subcat)
    setDesc(preset.desc || preset.label)
    setDescTouched(false)
    setError('')
  }

  function handleCategoryChange(event) {
    const nextCat = sanitizeTransactionCategory(type, event.target.value)
    const nextSubcat = getTransactionSubcategories(type, nextCat)[0]
    setPresetKey('')
    setCat(nextCat)
    setSubcat(nextSubcat)
    if (!descTouched) setDesc(getSuggestedDescription(type, nextCat, nextSubcat))
    setError('')
  }

  function handleSubcategoryChange(event) {
    const nextSubcat = sanitizeTransactionSubcategory(type, cat, event.target.value)
    setPresetKey('')
    setSubcat(nextSubcat)
    if (!descTouched) setDesc(getSuggestedDescription(type, cat, nextSubcat))
    setError('')
  }

  function switchType(nextType) {
    if (nextType === type) return
    const nextDraft = getDefaultTransactionDraft(nextType)
    setType(nextType)
    setCat(nextDraft.cat)
    setSubcat(nextDraft.subcat)
    setPresetKey('')
    setShowPresetBrowser(false)
    setDesc(nextDraft.desc)
    setDescTouched(false)
    setError('')
  }

  function handleAmountChange(event) {
    setAmount(normalizeAmountInput(event.target.value))
    setError('')
  }



  // Numpad input
  function numPress(k) {
    if (k === 'C') {
      setAmount('')
    } else if (k === '⌫') {
      setAmount(current => current.slice(0, -1))
    } else if (k === '.') {
      setAmount(current => {
        if (!current) return '0.'
        if (current.includes('.')) return current
        return `${current}.`
      })
    } else if (k === '00') {
      setAmount(current => {
        if (!current || current === '0') return '0'
        if (current.includes('.')) {
          const [intPart, decPart = ''] = current.split('.')
          if (decPart.length >= 2) return current
          return `${intPart}.${`${decPart}00`.slice(0, 2)}`
        }
        return `${current}00`
      })
    } else {
      setAmount(current => {
        if (current === '0') return String(k)
        if (current.includes('.')) {
          const [intPart, decPart = ''] = current.split('.')
          if (decPart.length >= 2) return current
          return `${intPart}.${decPart}${k}`
        }
        return `${current}${k}`
      })
    }
    setError('')
  }

  async function handleSave() {
    if (!amount || Number.parseFloat(amount) <= 0) {
      setError('Enter a valid amount before saving.')
      return
    }
    if (!entryDate) {
      setError('Pick a date before saving this entry.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const col = type === 'income' ? 'income' : 'expenses'
      const trimmedDesc = desc.trim()
      const payload = {
        desc: trimmedDesc,
        amount: parseFloat(amount),
        date: entryDate,
        cat,
        subcat,
        presetKey,
        recur,
        type,
        paymentStatus,
        accountId,
        accountBalanceLinked: Boolean(accountId),
        ...(isCreditCardAccount ? { billingCycle: billingCycle || 'auto' } : {}),
      }
      const transactionId = createOfflineTransactionId()

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!enqueueOfflineTransaction(user.uid, col, payload, transactionId)) {
          throw new Error('Could not save this entry offline. Please try again when connected.')
        }
      } else {
        try {
          await fsAddTransaction(user.uid, col, payload, accounts, transactionId)
        } catch (err) {
          if (!isRetryableNetworkError(err)) throw err
          console.error('Network failed while saving transaction. Queueing offline:', err)
          if (!enqueueOfflineTransaction(user.uid, col, payload, transactionId)) {
            throw new Error('The connection failed and this entry could not be saved offline.')
          }
        }
      }

      setDone(true)
      setTimeout(() => {
        const resetDraft = getDefaultTransactionDraft(type)
        setAmount('')
        setDesc(resetDraft.desc)
        setCat(resetDraft.cat)
        setSubcat(resetDraft.subcat)
        setPresetKey('')
        setDescTouched(false)
        setRecur('')
        setBillingCycle('auto')
        setPaymentStatus('paid')
        setAccountId(defaultAccountId)
        if (!defaultDate) setEntryDate(today())
        setDone(false)
        setSaving(false)
        if (onClose) onClose()
      }, 600)
    } catch (err) {
      setSaving(false)
      setDone(false)
      setError(err?.message || 'Could not save this entry right now. Check your connection and try again.')
    }
  }
  const color = isIncome ? 'var(--income-ink)' : 'var(--expense)'
  const bgColor = isIncome ? 'var(--income-dim)' : 'var(--expense-dim)'



  return (
    <div
      className={styles.wrap}
      onKeyDown={e => {
        if (e.key === 'Escape' && onClose) {
          e.preventDefault()
          onClose()
        }
      }}
    >
      {/* 1. FAST TYPE SEGMENT */}
      <div className={styles.typeRow} role="tablist" aria-label="Transaction type">
        <button
          type="button"
          className={`${styles.typeTab} ${!isIncome ? styles.typeTabExpense : ''}`}
          onClick={() => switchType('expense')}
          aria-pressed={!isIncome}
        >
          Expense
        </button>
        <button
          type="button"
          className={`${styles.typeTab} ${isIncome ? styles.typeTabIncome : ''}`}
          onClick={() => switchType('income')}
          aria-pressed={isIncome}
        >
          Income
        </button>
      </div>

      {/* 2. HERO AMOUNT INPUT */}
      <div className={styles.amountDisplay} style={{ color, borderColor: amount ? color : 'var(--border)', background: amount ? bgColor : 'var(--surface)' }}>
        <span className={styles.currencySign}>{s}</span>
        <input
          ref={amountRef}
          className={styles.amountInput}
          inputMode="decimal"
          aria-label="Amount"
          placeholder="0.00"
          value={amount}
          onChange={handleAmountChange}
          onKeyDown={e => {
            if (e.key === 'Enter' && amount && Number.parseFloat(amount) > 0) {
              e.preventDefault()
              handleSave()
            }
          }}
          autoFocus
        />
      </div>

      {/* 3. PRIMARY NOTE / DESCRIPTION INPUT */}
      <div className={styles.descRow}>
        <input
          className={styles.descInput}
          placeholder={isIncome ? 'What is this income? (e.g. Salary)' : 'What did you buy? (e.g. Lunch)'}
          value={desc}
          onChange={e => {
            setDesc(e.target.value)
            setDescTouched(true)
            setError('')
          }}
          onKeyDown={e => {
            if (e.key === 'Enter' && amount && Number.parseFloat(amount) > 0) {
              e.preventDefault()
              handleSave()
            }
          }}
        />
      </div>

      {/* 4. FAST 1-TAP CATEGORY PRESETS */}
      {visibleQuickPresets.length > 0 && (
        <div className={styles.quickPresetSection}>
          <div className={styles.quickCats}>
            {visibleQuickPresets.map(preset => {
              const active = presetKey === preset.key || (!presetKey && desc === preset.label)
              return (
                <button
                  key={preset.key}
                  type="button"
                  className={`${styles.quickCat} ${active ? styles.quickCatActive : ''}`}
                  onClick={() => applyPresetSelection(preset.key)}
                >
                  <span>{preset.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* 5. PRIMARY ATTRIBUTES (DATE & ACCOUNT) */}
      <div className={styles.metaGrid}>
        <label className={styles.metaField}>
          <span className={styles.fieldLabel}>Date</span>
          <div className={styles.dateFieldWrap}>
            <div className={`${styles.fieldControl} ${styles.dateFieldDisplay}`}>
              {formatDisplayDate(entryDate)}
            </div>
            <input
              type="date"
              className={`${styles.fieldControl} ${styles.dateFieldNative}`}
              value={entryDate}
              aria-label="Date"
              onChange={event => {
                setEntryDate(event.target.value)
                setError('')
              }}
            />
          </div>
        </label>
        <label className={styles.metaField}>
          <span className={styles.fieldLabel}>Account</span>
          <select
            className={styles.fieldControl}
            value={accountId}
            onChange={event => {
              setAccountId(event.target.value)
              setError('')
            }}
          >
            <option value="">No account selected</option>
            {accounts.map(account => (
              <option key={account._id} value={account._id}>
                {account.name} · {account.type}
              </option>
            ))}
          </select>
        </label>
        {isCreditCardAccount && billingCycleOptions.length > 0 && (
          <label className={`${styles.metaField} ${styles.metaFieldFull}`}>
            <span className={styles.fieldLabel}>💳 Billing Statement</span>
            <select
              className={styles.fieldControl}
              value={billingCycle}
              onChange={event => setBillingCycle(event.target.value)}
            >
              {billingCycleOptions.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* 6. SECONDARY ATTRIBUTES (PROGRESSIVE DISCLOSURE) */}
      <details
        ref={advancedRef}
        className={styles.advancedBox}
        onToggle={event => {
          if (!event.currentTarget.open) return
          requestAnimationFrame(() => requestAnimationFrame(() => {
            const details = advancedRef.current
            if (!details) return
            let container = details.parentElement
            while (container && container !== document.body) {
              const style = window.getComputedStyle(container)
              if (/auto|scroll/.test(style.overflowY)) break
              container = container.parentElement
            }
            if (container && container !== document.body) {
              const dRect = details.getBoundingClientRect()
              const cRect = container.getBoundingClientRect()
              const targetTop = dRect.top - cRect.top + container.scrollTop - 8
              container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
            }
            details.querySelector('select, input, textarea, button')?.focus({ preventScroll: true })
          }))
        }}
      >
        <summary className={styles.advancedSummary}>
          <span>Category &amp; extra details</span>
          <small>{cat || 'Auto-categorized'}{recur ? ` · ${recur}` : ''}{paymentStatus === 'unpaid' ? ' · Unpaid' : ''}</small>
        </summary>
        <div className={styles.advancedGrid}>
          <label className={styles.metaField}>
            <span className={styles.fieldLabel}>Category</span>
            <select
              className={styles.fieldControl}
              value={cat}
              onChange={handleCategoryChange}
            >
              {categories.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className={styles.metaField}>
            <span className={styles.fieldLabel}>Subcategory</span>
            <select
              className={styles.fieldControl}
              value={subcat}
              onChange={handleSubcategoryChange}
            >
              {subcategories.map(sc => (
                <option key={sc} value={sc}>{sc}</option>
              ))}
            </select>
          </label>
          <label className={styles.metaField}>
            <span className={styles.fieldLabel}>Payment status</span>
            <select
              className={styles.fieldControl}
              value={paymentStatus}
              onChange={event => {
                setPaymentStatus(event.target.value)
                setError('')
              }}
            >
              <option value="paid">Paid</option>
              <option value="unpaid">Unpaid</option>
            </select>
          </label>
          <label className={styles.metaField}>
            <span className={styles.fieldLabel}>Recurrence</span>
            <select
              className={styles.fieldControl}
              value={recur}
              onChange={event => {
                setRecur(event.target.value)
                setError('')
              }}
            >
              {RECUR_OPTIONS.map(option => <option key={option.value || 'none'} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
      </details>

      {error && <div className={styles.formError} role="alert">{error}</div>}

      {/* 7. FAST SAVE DOCK */}
      <div className={styles.saveDock}>
        <button type="button" className={styles.cancelBtn} onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button
          className={styles.saveBtn}
          style={{ background: done ? 'var(--accent)' : color, color: isIncome || done ? 'var(--accent-contrast, #09090b)' : '#ffffff' }}
          onClick={handleSave}
          disabled={done || saving || !entryDate || !amount || Number.parseFloat(amount) <= 0}
        >
          {done ? '✓ Saved!' : saving ? 'Saving...' : `${isIncome ? 'Add income' : 'Add expense'} · ${s}${amount || '0.00'}`}
        </button>
      </div>
    </div>
  )
}
