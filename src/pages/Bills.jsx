import { useEffect, useMemo, useRef, useState } from 'react'
import { fsAdd, fsDel, fsMarkBillPaid, fsUndoBillPayment } from '../lib/firestore'
import { createAccountFeedback } from '../lib/appFeedback'
import { getBillPeriodInfo, getVirtualBills } from '../lib/bills'
import { fmt, formatDisplayDate, RECUR_OPTIONS, today, playTick, displayValue, maskMoney } from '../lib/utils'
import { getRecurringOccurrenceKey } from '../lib/recurrence'
import { Button } from '../components/ui/Button'
import SwipeableCard from '../components/SwipeableCard'
import ModalShell from '../components/ui/ModalShell'
import styles from './Page.module.css'
import bStyles from './Bills.module.css'

const BILL_FREQS = RECUR_OPTIONS.filter(option => option.value !== '' && option.value !== 'daily')

function createBillForm() {
  return {
    name: '',
    amount: '',
    due: '',
    dueMonth: '',
    cat: 'Bills',
    subcat: '',
    presetKey: '',
    freq: 'monthly',
    accountId: '',
    autoDeduct: false,
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function getBillDueLabel(bill) {
  const freq = bill.freq || 'monthly'
  const due = Number(bill.due)
  const weekDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  
  if (freq === 'weekly' || freq === 'bi-weekly') {
    return weekDays[due] || `Day ${due}`
  }
  if (freq === 'yearly') {
    const monthName = MONTHS[Number(bill.dueMonth) || 0] || 'Jan'
    return `${monthName} ${due}`
  }
  return `Day ${due}`
}

function getStatusStyle(status) {
  if (status === 'paid') return { background: 'var(--accent-glow)', color: 'var(--accent)' }
  if (status === 'overdue') return { background: 'var(--red-dim)', color: 'var(--red)' }
  if (status === 'due' || status === 'soon') return { background: 'var(--amber-dim)', color: 'var(--amber)' }
  return { background: 'var(--blue-dim)', color: 'var(--blue)' }
}

function getBillStatusRank(status = '') {
  return {
    overdue: 0,
    due: 1,
    soon: 2,
    upcoming: 3,
    paid: 4,
  }[status] ?? 9
}

function getMonthlyEquivalent(amount, freq = 'monthly') {
  const numericAmount = Number(amount) || 0
  if (!numericAmount) return 0
  switch (freq) {
    case 'weekly': return (numericAmount * 52) / 12
    case 'bi-weekly': return (numericAmount * 26) / 12
    case 'tri-weekly': return (numericAmount * (365 / 21)) / 12
    case 'quad-weekly': return (numericAmount * (365 / 28)) / 12
    case 'semi-monthly': return (numericAmount * 24) / 12
    case 'yearly': return numericAmount / 12
    case 'monthly':
    default:
      return numericAmount
  }
}

let globalHandledTargetAt = 0

export default function Bills({ user, data, symbol, privacyMode = false, billPaymentTarget = null, embedded = false }) {
  const { confirmApp, confirmDeleteApp, notifyApp } = createAccountFeedback(user?.uid)
  const s = symbol || '₱'
  const money = value => displayValue(privacyMode, fmt(value, s), maskMoney(s))
  const [form, setForm] = useState(createBillForm())
  const [paymentBill, setPaymentBill] = useState(null)
  const [paymentForm, setPaymentForm] = useState({ amount: '', date: today(), accountId: '' })
  const [paymentSaving, setPaymentSaving] = useState(false)
  const [billSaving, setBillSaving] = useState(false)
  const paymentLock = useRef(false)
  const billLock = useRef(false)
  const [showDrawer, setShowDrawer] = useState(false)
  const accounts = Array.isArray(data?.accounts) ? data.accounts : []

  // Lock background body scroll when drawer or payment modal is open
  useEffect(() => {
    if (showDrawer || paymentBill) {
      const prevBodyOverflow = document.body.style.overflow
      const prevHtmlOverflow = document.documentElement.style.overflow
      document.body.style.overflow = 'hidden'
      document.documentElement.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = prevBodyOverflow
        document.documentElement.style.overflow = prevHtmlOverflow
      }
    }
  }, [showDrawer, paymentBill])

  const accountNameById = useMemo(() => {
    const map = new Map()
    accounts.forEach(acc => {
      if (acc?._id) map.set(acc._id, acc.name || 'Account')
    })
    return map
  }, [accounts])
  const allBillsList = useMemo(() => [
    ...(data?.bills || []),
    ...getVirtualBills(data)
  ], [data?.bills, data?.debts, data?.accounts, data?.expenses, data?.transfers])

  const billsWithStatus = useMemo(() => allBillsList.map(bill => ({
    ...bill,
    period: getBillPeriodInfo(bill),
  })), [allBillsList])
  const sortedBillsWithStatus = useMemo(() => {
    return [...billsWithStatus].sort((left, right) => {
      const leftRank = getBillStatusRank(left.period?.status)
      const rightRank = getBillStatusRank(right.period?.status)
      if (leftRank !== rightRank) return leftRank - rightRank
      return String(left.period?.dueDate || '').localeCompare(String(right.period?.dueDate || ''))
    })
  }, [billsWithStatus])

  const overdueBills = useMemo(() => sortedBillsWithStatus.filter(b => b.period?.status === 'overdue'), [sortedBillsWithStatus])
  const dueSoonBills = useMemo(() => sortedBillsWithStatus.filter(b => b.period?.status === 'due' || b.period?.status === 'soon'), [sortedBillsWithStatus])
  const upcomingBills = useMemo(() => sortedBillsWithStatus.filter(b => b.period?.status === 'upcoming'), [sortedBillsWithStatus])
  const paidBills = useMemo(() => sortedBillsWithStatus.filter(b => b.period?.status === 'paid'), [sortedBillsWithStatus])
  const billTrustStats = useMemo(() => {
    const stats = billsWithStatus.reduce((summary, bill) => {
      const monthly = getMonthlyEquivalent(bill.amount, bill.freq)
      const status = bill.period?.status || ''
      return {
        monthlyCommitment: summary.monthlyCommitment + monthly,
        overdue: summary.overdue + (status === 'overdue' ? 1 : 0),
        dueSoon: summary.dueSoon + (status === 'due' || status === 'soon' ? 1 : 0),
        paid: summary.paid + (bill.period?.paid ? 1 : 0),
        linked: summary.linked + (bill.accountId ? 1 : 0),
      }
    }, { monthlyCommitment: 0, overdue: 0, dueSoon: 0, paid: 0, linked: 0 })

    return {
      ...stats,
      total: billsWithStatus.length,
    }
  }, [billsWithStatus])

  function set(key, value) {
    setForm(current => ({ ...current, [key]: value }))
  }

  const billNameInputRef = useRef(null)

  function handleNameChange(value) {
    setForm(current => ({ ...current, name: value, presetKey: '' }))
  }

  async function handleAdd() {
    const amount = Number(form.amount)
    const due = Number(form.due)
    const freq = form.freq || 'monthly'

    if (!form.name.trim() || !form.amount || form.due === '') {
      notifyApp({ title: 'Bill needs details', message: 'Add a bill name, amount, and due day before saving.', tone: 'warning' })
      return
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      notifyApp({ title: 'Check bill amount', message: 'Bill amount must be greater than zero.', tone: 'warning' })
      return
    }

    if (freq === 'weekly' || freq === 'bi-weekly') {
      if (!Number.isFinite(due) || due < 0 || due > 6) {
        notifyApp({ title: 'Check weekday', message: 'Please select a valid weekday.', tone: 'warning' })
        return
      }
    } else {
      if (!Number.isFinite(due) || due < 1 || due > 31) {
        notifyApp({ title: 'Check due day', message: 'Due day must be between 1 and 31.', tone: 'warning' })
        return
      }
    }

    const payload = {
      name: form.name.trim(),
      amount,
      due: parseInt(form.due, 10),
      cat: 'Bills',
      subcat: form.subcat,
      presetKey: form.presetKey || '',
      freq: form.freq,
      paid: false,
      paidPeriods: {},
      type: 'bill',
      accountId: form.accountId || '',
      autoDeduct: Boolean(form.autoDeduct),
    }

    if (freq === 'quarterly' || freq === 'yearly') {
      payload.dueMonth = parseInt(form.dueMonth || '0', 10)
    }

    if (billLock.current) return
    billLock.current = true; setBillSaving(true)
    try { await fsAdd(user.uid, 'bills', payload); setForm(createBillForm()); notifyApp({title:'Bill added',message:payload.name,tone:'success'}) }
    catch (error) { notifyApp({title:'Bill not saved',message:error.message || 'Could not save bill.',tone:'error'}) }
    finally { billLock.current = false; setBillSaving(false) }
  }

  function openPayment(bill) {
    playTick()
    setPaymentBill(bill)
    setPaymentForm({
      amount: String(Number(bill.amount) || ''),
      date: today(),
      accountId: bill.accountId || accounts[0]?._id || '',
    })
  }

  function closePayment() {
    setPaymentBill(null)
    setPaymentForm({ amount: '', date: today(), accountId: '' })
  }

  async function handleMarkPaid(skipExpense = false) {
    playTick()
    if (!paymentBill) return
    const amount = Number(paymentForm.amount)
    const settledAmount = skipExpense ? Number(paymentBill.amount) : amount
    if (!Number.isFinite(settledAmount) || settledAmount <= 0) {
      notifyApp({ title: 'Check payment amount', message: 'Enter a valid amount greater than zero.', tone: 'warning' }); return
    }
    if (paymentLock.current) return
    if (!paymentForm.date) {
      notifyApp({ title: 'Payment date needed', message: 'Choose the date this bill was paid.', tone: 'warning' })
      return
    }

    paymentLock.current = true
    setPaymentSaving(true)
    try {
      await fsMarkBillPaid(user.uid, paymentBill, {
        amount: settledAmount,
        date: paymentForm.date,
        accountId: skipExpense ? '' : paymentForm.accountId,
        skipExpense,
        source: 'bill-payment',
      }, accounts)
      notifyApp({
        title: skipExpense ? 'Cycle marked settled' : 'Bill marked paid',
        message: skipExpense 
          ? `${paymentBill.name} was moved to the next upcoming cycle without creating a duplicate expense.`
          : `${paymentBill.name} was saved as an expense${paymentForm.accountId ? ' and applied to the selected account' : ''}.`,
        tone: 'success',
      })
      closePayment()
    } catch (err) {
      console.error(err)
      notifyApp({ title: 'Payment not saved', message: err.message || 'Could not save this payment right now. Check your connection and try again.', tone: 'error' })
    } finally {
      paymentLock.current = false
      setPaymentSaving(false)
    }
  }

  async function handleUndoPaid(bill) {
    playTick()
    const period = getBillPeriodInfo(bill)

    const confirmed = await confirmApp({
      title: `Mark ${bill.name} unpaid?`,
      message: `This marks the bill unpaid for ${formatDisplayDate(period.dueDate)} and removes its linked expense, if any, from History.`,
      confirmLabel: 'Undo and delete expense',
      cancelLabel: 'Cancel',
      tone: 'danger',
    })
    if (!confirmed) return

    try {
      const undone = await fsUndoBillPayment(user.uid, bill, period.key)
      if (!undone) {
        notifyApp({ title: 'No payment to undo', message: 'The selected payment is no longer recorded. Refresh to see the current bill status.', tone: 'info' })
        return
      }
      notifyApp({ title: 'Bill unpaid', message: 'Bill status was undone and its linked transaction, if any, removed.', tone: 'success' })
    } catch (error) {
      console.error('Could not undo bill payment', error)
      notifyApp({
        title: 'Payment not undone',
        message: error.message?.startsWith('Bill payment changed') ? error.message : 'Could not undo this payment right now. Check your connection and try again.',
        tone: 'error',
      })
    }
  }

  async function handleDeleteBill(bill) {
    if (!bill || bill.isVirtual) return
    if (!(await confirmDeleteApp(bill.name))) return
    try {
      await fsDel(user.uid, 'bills', bill._id)
      notifyApp({ title: 'Bill deleted', message: `${bill.name} was removed.`, tone: 'success' })
    } catch {
      notifyApp({ title: 'Delete failed', message: 'Could not delete this bill. Try again.', tone: 'error' })
    }
  }

  useEffect(() => {
    if (!billPaymentTarget?.billId) return
    if (globalHandledTargetAt === billPaymentTarget.at) return
    const allBills = [...(data?.bills || []), ...getVirtualBills(data)]
    const target = allBills.find(bill => bill._id === billPaymentTarget.billId)
    if (!target) return
    openPayment(target)
    globalHandledTargetAt = billPaymentTarget.at
  }, [billPaymentTarget?.at, billPaymentTarget?.billId, data])

  const paymentPeriod = paymentBill ? getBillPeriodInfo(paymentBill) : null
  const paymentAccountName = paymentForm.accountId ? accountNameById.get(paymentForm.accountId) || 'Selected account' : ''

  const renderBillCard = (row) => {
    const statusPeriod = row.period || {}
    const isPaid = statusPeriod.paid
    const statusStyle = getStatusStyle(statusPeriod.status)
    const dueLabel = getBillDueLabel(row)
    
    return (
      <SwipeableCard
        key={row._id}
        onSwipeRight={isPaid ? () => handleUndoPaid(row) : () => openPayment(row)}
        rightLabel={isPaid ? 'Undo' : 'Mark Paid'}
        rightIcon={isPaid ? '↺' : '✓'}
        rightTone={isPaid ? 'amber' : 'success'}
        onSwipeLeft={!row.isVirtual ? () => handleDeleteBill(row) : null}
        leftLabel="Delete"
        leftIcon="✕"
        leftTone="danger"
        onDoubleTap={() => !isPaid && openPayment(row)}
      >
        <div className={`${bStyles.billCard} ${isPaid ? bStyles.billCardPaid : ''}`}>
          <div className={bStyles.billCardHeader}>
            <div>
              <h4 className={bStyles.billCardTitle}>{row.name}</h4>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2 }}>
                <span className={bStyles.billCardSubcat}>{row.subcat || row.cat}</span>
                {!isPaid && row.autoDeduct && (
                  <span style={{ background: 'var(--amber-glow, rgba(245, 158, 11, 0.15))', color: 'var(--amber, #f59e0b)', fontSize: 10, padding: '2px 6px', borderRadius: 4, fontWeight: 600 }}>
                    ⚡ Auto-deduct scheduled
                  </span>
                )}
                {!isPaid && !row.autoDeduct && (
                  <span style={{ background: 'var(--amber-glow, rgba(245, 158, 11, 0.15))', color: 'var(--amber, #f59e0b)', fontSize: 10, padding: '2px 6px', borderRadius: 4, fontWeight: 600 }}>
                    Due · choose when paying
                  </span>
                )}
                {isPaid && (
                  <span style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', fontSize: 10, padding: '2px 6px', borderRadius: 4, fontWeight: 600 }}>
                    ✓ Settled
                  </span>
                )}
              </div>
            </div>
            <span style={{ ...statusStyle, borderRadius: 20, padding: '4px 10px', fontSize: 10, fontWeight: 700 }}>
              {statusPeriod.label}
            </span>
          </div>
          <div className={bStyles.billCardBody}>
            <div className={bStyles.billCardDetail}>
              <span className={bStyles.detailLabel}>Account</span>
              <span className={bStyles.detailValue}>
                {row.accountId ? (accountNameById.get(row.accountId) || 'Missing account') : 'Choose when paying'}
              </span>
            </div>
            <div className={bStyles.billCardDetail}>
              <span className={bStyles.detailLabel}>Due Date</span>
              <span className={bStyles.detailValue}>
                {dueLabel} ({formatDisplayDate(statusPeriod.dueDate)})
              </span>
            </div>
            <div className={bStyles.billCardDetail}>
              <span className={bStyles.detailLabel}>Frequency</span>
              <span className={bStyles.detailValue}>
                {BILL_FREQS.find(option => option.value === row.freq)?.label || row.freq}
              </span>
            </div>
          </div>
          <div className={bStyles.billCardFooter}>
            <div className={bStyles.billCardPrice}>
              <span className={bStyles.detailLabel}>Amount</span>
              <strong className={bStyles.billCardAmount}>{money(row.amount)}</strong>
            </div>
            <div className={bStyles.billCardActions}>
              {isPaid ? (
                <button type="button" className={bStyles.undoBtn} onClick={() => handleUndoPaid(row)}>Undo</button>
              ) : (
                <button type="button" className={bStyles.payBtn} onClick={() => openPayment(row)}>
                  {statusPeriod.status === 'overdue' ? 'Pay overdue' : 'Mark paid'}
                </button>
              )}
              {!row.isVirtual && (
                <button type="button" className={bStyles.delBtn} onClick={() => handleDeleteBill(row)} aria-label={`Delete ${row.name}`} title="Delete bill">🗑</button>
              )}
            </div>
          </div>
        </div>
      </SwipeableCard>
    )
  }

  return (
    <>
      <div className={embedded ? '' : styles.page}>
        {!embedded && (
          <div className={styles.header} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div className={styles.title}>Bills</div>
              <div className={styles.sub}>Plan recurring bills here, then mark a period paid only when money actually leaves an account.</div>
            </div>
            <Button type="button" variant="primary" onClick={() => setShowDrawer(true)}>
              + Add Bill
            </Button>
          </div>
        )}
        
        {embedded && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div style={{ color: 'var(--text2)', fontSize: '14px' }}>
              Plan recurring bills, then mark them paid when money leaves an account.
            </div>
            <Button type="button" variant="primary" onClick={() => setShowDrawer(true)}>
              + Add Bill
            </Button>
          </div>
        )}

        <div className={styles.trustGrid}>
          <div className={styles.trustCard}>
            <span>Monthly commitment</span>
            <strong>{money(billTrustStats.monthlyCommitment)}</strong>
            <small>Monthly equivalent across all active recurring bills.</small>
          </div>
          <div className={styles.trustCard}>
            <span>Needs attention</span>
            <strong>{billTrustStats.overdue ? `${billTrustStats.overdue} overdue` : `${billTrustStats.dueSoon} due soon`}</strong>
            <small>{billTrustStats.overdue ? 'Overdue bills can still be marked paid.' : 'Due and upcoming bills are ready to review.'}</small>
          </div>
          <div className={styles.trustCard}>
            <span>Account defaults</span>
            <strong>{billTrustStats.linked}/{billTrustStats.total || 0}</strong>
            <small>Default pay-from accounts are optional and can be changed on payment.</small>
          </div>
          <div className={styles.trustCard}>
            <span>Payment rule</span>
            <strong>Paid creates expense</strong>
            <small>Marking paid creates one History expense. Account movement happens only if an account is selected.</small>
          </div>
        </div>

        <div className={bStyles.prioritySections}>
            {overdueBills.length > 0 && (
              <div className={bStyles.prioritySection}>
                <h3 className={bStyles.sectionHeader} style={{ color: 'var(--red)' }}>🔴 Overdue</h3>
                <div className={bStyles.billsGrid}>
                  {overdueBills.map(renderBillCard)}
                </div>
              </div>
            )}

            {dueSoonBills.length > 0 && (
              <div className={bStyles.prioritySection}>
                <h3 className={bStyles.sectionHeader} style={{ color: 'var(--amber)' }}>⏳ Due Soon</h3>
                <div className={bStyles.billsGrid}>
                  {dueSoonBills.map(renderBillCard)}
                </div>
              </div>
            )}

            {upcomingBills.length > 0 && (
              <div className={bStyles.prioritySection}>
                <h3 className={bStyles.sectionHeader} style={{ color: 'var(--blue)' }}>📅 Upcoming</h3>
                <div className={bStyles.billsGrid}>
                  {upcomingBills.map(renderBillCard)}
                </div>
              </div>
            )}

            {paidBills.length > 0 && (
              <div className={bStyles.prioritySection}>
                <h3 className={bStyles.sectionHeader} style={{ color: 'var(--accent)' }}>✅ Paid</h3>
                <div className={bStyles.billsGrid}>
                  {paidBills.map(renderBillCard)}
                </div>
              </div>
            )}

            {sortedBillsWithStatus.length === 0 && (
              <div className={bStyles.emptyState}>
                <h4>No active bills yet</h4>
                <div style={{ marginTop: '16px' }}>
                  <Button type="button" variant="primary" onClick={() => setShowDrawer(true)}>+ Add Bill</Button>
                </div>
              </div>
            )}
        </div>
      </div>

      {showDrawer && (
        <ModalShell
          isOpen={showDrawer}
          onClose={() => setShowDrawer(false)}
          overlayClassName={bStyles.drawerOverlay}
          className={bStyles.drawerContent}
          ariaLabel="Add Recurring Bill"
        >
            <div className={bStyles.drawerHeader}>
              <h3>Add Recurring Bill</h3>
              <button className={bStyles.drawerClose} onClick={() => setShowDrawer(false)}>✕</button>
            </div>
            <div className={bStyles.drawerBody}>
              <div className={styles.formGroup}>
                <label>Bill name</label>
                <input ref={billNameInputRef} placeholder="e.g. Meralco" value={form.name} onChange={e => handleNameChange(e.target.value)} />
              </div>
              <div className={styles.formGroup}>
                <label htmlFor="bill-payment-amount">Amount ({s})</label>
                <input type="number" min="0" placeholder="0.00" value={form.amount} onChange={e => set('amount', e.target.value)} />
              </div>
              <div className={styles.formGroup}>
                <label>Frequency</label>
                <select value={form.freq} onChange={e => {
                  const nextFreq = e.target.value
                  let defaultDue = '15'
                  if (nextFreq === 'weekly' || nextFreq === 'bi-weekly') {
                    defaultDue = '5'
                  }
                  setForm(current => ({ ...current, freq: nextFreq, due: defaultDue, dueMonth: nextFreq === 'quarterly' || nextFreq === 'yearly' ? String(new Date().getMonth()) : '' }))
                }}>
                  {BILL_FREQS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </div>
              <div className={styles.formGroup}>
                {form.freq === 'weekly' || form.freq === 'bi-weekly' ? (
                  <>
                    <label>Due day of week</label>
                    <select value={form.due} onChange={e => set('due', e.target.value)}>
                      <option value="0">Sunday</option>
                      <option value="1">Monday</option>
                      <option value="2">Tuesday</option>
                      <option value="3">Wednesday</option>
                      <option value="4">Thursday</option>
                      <option value="5">Friday</option>
                      <option value="6">Saturday</option>
                    </select>
                  </>
                ) : form.freq === 'quarterly' || form.freq === 'yearly' ? (
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <div style={{ flex: 1 }}>
                      <label>{form.freq === 'quarterly' ? 'First month' : 'Due month'}</label>
                      <select value={form.dueMonth || '0'} onChange={e => set('dueMonth', e.target.value)}>
                        {MONTHS.map((m, idx) => (
                          <option key={m} value={String(idx)}>{m}</option>
                        ))}
                      </select>
                    </div>
                    <div style={{ width: '80px' }}>
                      <label>Day (1-31)</label>
                      <input type="number" min={1} max={31} value={form.due} onChange={e => set('due', e.target.value)} />
                    </div>
                  </div>
                ) : (
                  <>
                    <label>Due day of month (1-31)</label>
                    <input type="number" min={1} max={31} placeholder="e.g. 15" value={form.due} onChange={e => set('due', e.target.value)} />
                  </>
                )}
              </div>
              <div className={styles.formGroup}>
                <label>Default pay-from account</label>
                <select value={form.accountId} onChange={e => set('accountId', e.target.value)}>
                  <option value="">Choose when paying</option>
                  {accounts.map(acc => (
                    <option key={acc._id} value={acc._id}>
                      {acc.name} - {acc.type}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.formGroup} style={{ marginTop: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.88rem', fontWeight: 600, color: 'var(--text1)' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(form.autoDeduct)}
                    onChange={e => set('autoDeduct', e.target.checked)}
                    style={{ width: 16, height: 16, accentColor: 'var(--amber)', cursor: 'pointer' }}
                  />
                  ⚡ Auto-deduct on due date
                </label>
                <span style={{ fontSize: '0.75rem', color: 'var(--text3)', marginTop: 2, display: 'block', paddingLeft: 24 }}>
                  Automatically logs payment and deducts from account on due date.
                </span>
              </div>
            </div>
            <div className={bStyles.drawerFooter}>
              <button className={styles.btnGhost} onClick={() => setShowDrawer(false)} style={{ flex: 1 }}>Cancel</button>
              <button className={styles.btnAdd} onClick={handleAdd} disabled={billSaving} style={{ flex: 2, margin: 0 }}>{billSaving ? "Saving…" : "Add Bill"}</button>
            </div>
        </ModalShell>
      )}
      
      {paymentBill && (
        <ModalShell
          isOpen={!!paymentBill}
          onClose={closePayment}
          overlayStyle={{
            position: 'fixed',
            inset: 0,
            zIndex: 700,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: '24px 16px',
            background: 'rgba(8, 12, 18, 0.22)',
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
          }}
          className={styles.formCard}
          style={{ width: 'min(500px, 100%)', margin: 0, padding: 24, backgroundColor: 'var(--surface)', borderRadius: 24 }}
          ariaLabel={`Mark ${paymentBill.name} paid`}
        >
              <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 24, margin: '0 0 16px', color: 'var(--text)' }}>
                Mark {paymentBill.name} paid
              </h2>

              <div className={styles.formGroup}>
                <label>Amount ({s})</label>
                <input
                  id="bill-payment-amount"
                  type="number"
                  min="0"
                  value={paymentForm.amount}
                  onChange={event => setPaymentForm(current => ({ ...current, amount: event.target.value }))}
                />
              </div>
              <div className={styles.formGroup}>
                <label htmlFor="bill-payment-date">Payment date</label>
                <div className={styles.dateFieldWrap}>
                  <div className={styles.dateFieldDisplay}>
                    {paymentForm.date ? formatDisplayDate(paymentForm.date) : 'Choose date'}
                  </div>
                  <input
                    id="bill-payment-date"
                    type="date"
                    className={styles.dateFieldNative}
                    value={paymentForm.date}
                    onChange={event => setPaymentForm(current => ({ ...current, date: event.target.value }))}
                  />
                </div>
                <div className={styles.helper}>Due for this period: {formatDisplayDate(paymentPeriod?.dueDate)}</div>
              </div>
              <div className={styles.formGroup}>
                <label htmlFor="bill-payment-account">Pay from account</label>
                <select id="bill-payment-account"
                  value={paymentForm.accountId}
                  onChange={event => setPaymentForm(current => ({ ...current, accountId: event.target.value }))}
                >
                  <option value="">No account movement</option>
                  {accounts.map(acc => (
                    <option key={acc._id} value={acc._id}>
                      {acc.name} - {acc.type}
                    </option>
                  ))}
                </select>
                <div className={styles.helper}>
                  {paymentAccountName ? `This will deduct ${s}${paymentForm.amount || 0} from ${paymentAccountName} and record the expense in your history.` : 'This will record the expense in your history without affecting your account balances.'}
                </div>
              </div>
              <div className={styles.formRow} style={{ justifyContent: 'flex-end', gap: 8, marginTop: 28, flexWrap: 'wrap' }}>
                <button type="button" className={styles.btnGhost} onClick={closePayment} disabled={paymentSaving}>Cancel</button>
                <button 
                  type="button" 
                  className={styles.btnGhost} 
                  style={{ border: '1px solid var(--border2)', color: 'var(--text)', background: 'var(--surface2)', padding: '0 14px' }}
                  onClick={() => handleMarkPaid(true)} 
                  disabled={paymentSaving}
                  title="Marks this cycle as settled without creating a duplicate expense"
                >
                  ✓ Already paid
                </button>
                <button type="button" className={styles.btnAdd} style={{ width: 'auto', padding: '0 20px' }} onClick={() => handleMarkPaid(false)} disabled={paymentSaving}>
                  {paymentSaving ? 'Saving...' : paymentForm.accountId ? 'Deduct & Save Expense' : 'Record expense only'}
                </button>
              </div>
        </ModalShell>
      )}
    </>
  )
}
