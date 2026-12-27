import { db, storage } from '../firebase'
import {
  collection, addDoc, deleteDoc, updateDoc, setDoc, deleteField,
  doc, query, orderBy, onSnapshot, getDoc, getDocs, writeBatch, runTransaction, FieldPath
} from 'firebase/firestore'
import { deleteObject, ref as storageRef, uploadBytes } from 'firebase/storage'
import { getAccountBalanceDelta, shouldAffectCurrentAccountBalance } from '../finance'
import { getBillPeriodInfo, getBillPaidPeriods, parseBillDueDay } from '../bills'
import { getMonthKey, normalizeDate, today } from '../utils'

import {
  userCol, fsAdd, fsUpdate, fsDel,
  chunkList, getAccountRef, buildAccountLookup, queueAccountAdjustment,
  hasOwn, getTransactionState, applyAccountAdjustments,
  getTransferOutDelta, getTransferInDelta, deleteReceiptAsset, getReceiptExtension
} from './core'

export async function fsAddTransaction(uid, col, data, accounts = [], transactionId = '') {
  const accountLookup = buildAccountLookup(accounts)
  const tx = getTransactionState(data, {
    accountBalanceLinked: Boolean(data?.accountBalanceLinked ?? data?.accountId),
  })
  const transactionRef = transactionId
    ? doc(userCol(uid, col), transactionId)
    : doc(userCol(uid, col))
  const payload = {
    ...data,
    date: tx.date,
    amount: tx.amount,
    paymentStatus: tx.paymentStatus,
    accountId: tx.accountId,
    accountBalanceLinked: tx.accountBalanceLinked,
    accountBalanceApplied: tx.accountBalanceApplied,
    createdAt: Date.now(),
  }
  if (transactionId) {
    return runTransaction(db, async transaction => {
      const existingSnap = await transaction.get(transactionRef)
      const state = existingSnap.exists()
        ? getTransactionState(existingSnap.data(), {}, { useStoredApplied: true })
        : tx
      const shouldApply = Boolean(
        state.accountBalanceLinked
        && state.accountId
        && state.paymentStatus === 'paid'
        && state.date
        && state.date <= today()
      )
      // Validate every newly linked/reference account, including unpaid or future entries.
      const accountRef = state.accountId ? getAccountRef(uid, state.accountId) : null
      const accountSnap = accountRef ? await transaction.get(accountRef) : null

      if (existingSnap.exists()) {
        if (!state.accountBalanceApplied && shouldApply && accountSnap?.exists()) {
          const account = accountSnap.data()
          transaction.update(transactionRef, { accountBalanceApplied: true })
          transaction.update(accountRef, {
            balance: (Number(account.balance) || 0) + getAccountBalanceDelta(account, state.type, state.amount),
          })
        }
        return transactionRef
      }

      if (state.accountId && !accountSnap?.exists()) throw new Error('Selected account no longer exists.')
      const accountBalanceApplied = Boolean(shouldApply && accountSnap?.exists())
      transaction.set(transactionRef, { ...payload, accountBalanceApplied })
      if (accountBalanceApplied) {
        const account = accountSnap.data()
        transaction.update(accountRef, {
          balance: (Number(account.balance) || 0) + getAccountBalanceDelta(account, tx.type, tx.amount),
        })
      }
      return transactionRef
    })
  }

  const adjustments = new Map()
  const batch = writeBatch(db)
  const accountBalanceApplied = Boolean(tx.accountBalanceApplied && accountLookup.has(tx.accountId))

  if (accountBalanceApplied && tx.accountId) {
    const account = accountLookup.get(tx.accountId)
    if (account) queueAccountAdjustment(adjustments, tx.accountId, getAccountBalanceDelta(account, tx.type, tx.amount))
  }

  batch.set(transactionRef, { ...payload, accountBalanceApplied })
  applyAccountAdjustments(batch, uid, adjustments, accountLookup)
  await batch.commit()
  return transactionRef
}


export async function fsMarkBillPaid(uid, bill = {}, payment = {}, accounts = []) {
  if (!uid || !bill?._id) throw new Error('Bill is required.')

  const amount = Number(payment.amount ?? bill.amount)
  const date = normalizeDate(payment.date) || today()
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Payment amount must be greater than zero.')
  if (!date) throw new Error('Payment date is required.')

  const period = getBillPeriodInfo(bill, payment.periodReferenceDate || today())
  if (!period.key) throw new Error('Invalid bill due weekday. Review the bill in Recurring before marking it paid.')
  const requestedAccountId = payment.skipExpense ? '' : (payment.accountId ?? bill.accountId ?? '')
  let existingPayment = null
  if (!payment.skipExpense) {
    const expenseSnap = await getDocs(userCol(uid, 'expenses'))
    const existingExpenses = expenseSnap.docs
      .map(expenseDoc => ({ ...expenseDoc.data(), _id: expenseDoc.id }))
    existingPayment = existingExpenses.find(tx => tx.billId === bill._id && tx.billPeriodKey === period.key)
      || existingExpenses.find(tx => (
        tx.recur
        && tx.cat === 'Bills'
        && String(tx.desc || '').trim().toLowerCase() === String(bill.name || '').trim().toLowerCase()
        && Math.abs((Number(tx.amount) || 0) - amount) <= 0.01
        && normalizeDate(tx.date) === date
        && (tx.accountId || '') === requestedAccountId
      ))
  }

  const accountId = payment.skipExpense ? '' : (existingPayment?.accountId ?? requestedAccountId)
  const paidAt = Date.now()
  const billRef = doc(db, 'users', uid, 'bills', bill._id)
  const paymentId = existingPayment?._id || `bill-${encodeURIComponent(bill._id)}-${encodeURIComponent(period.key)}`
  const paymentRef = payment.skipExpense ? null : doc(db, 'users', uid, 'expenses', paymentId)
  const paymentDate = date
  const existingPaymentDate = normalizeDate(existingPayment?.date)
  const shouldApplyBalance = Boolean(accountId && (
    paymentDate <= today() || (existingPaymentDate && existingPaymentDate <= today())
  ))
  const accountRef = accountId ? getAccountRef(uid, accountId) : null

  const result = await runTransaction(db, async transaction => {
    const billSnap = await transaction.get(billRef)
    const paymentSnap = paymentRef ? await transaction.get(paymentRef) : null
    const accountSnap = accountRef ? await transaction.get(accountRef) : null
    const billData = billSnap.exists() ? billSnap.data() : {}
    const billFrequency = bill.freq || billData.freq || 'monthly'
    const billDue = parseBillDueDay(bill.due ?? billData.due, billFrequency)
    if (billDue === null) throw new Error('Invalid bill due day. Review the bill in Recurring before marking it paid.')
    const paidPeriods = billData.paidPeriods && typeof billData.paidPeriods === 'object' ? billData.paidPeriods : {}
    const priorPeriod = paidPeriods[period.key]

    if (priorPeriod) {
      return {
        transactionId: priorPeriod.expenseId || paymentId,
        paidAt: priorPeriod.paidAt || billData.paidAt || paidAt,
        paidPeriods,
      }
    }

    const currentPayment = paymentSnap?.exists() ? paymentSnap.data() : existingPayment
    if (currentPayment && (currentPayment.accountId || '') !== requestedAccountId) throw new Error('An existing payment uses another account. Review History.')
    if (accountId && !accountSnap?.exists()) throw new Error('Selected payment account no longer exists.')
    const paymentAccountId = currentPayment?.accountId ?? requestedAccountId
    const settledAmount = Number(currentPayment?.amount) || amount
    const settledDate = normalizeDate(currentPayment?.date) || paymentDate
    let accountBalanceApplied = Boolean(currentPayment?.accountBalanceApplied)
    let transactionPayload = null

    if (paymentRef && !paymentSnap?.exists()) {
      accountBalanceApplied = Boolean(shouldApplyBalance && accountSnap?.exists())
      transactionPayload = {
        desc: `${bill.name || 'Bill'} payment`,
        amount,
        date: paymentDate,
        cat: 'Bills',
        subcat: bill.subcat || 'Other',
        presetKey: bill.presetKey || '',
        recur: '',
        type: 'expense',
        paymentStatus: 'paid',
        accountId: paymentAccountId,
        accountBalanceLinked: Boolean(paymentAccountId),
        accountBalanceApplied,
        billId: bill._id,
        billPeriodKey: period.key,
        source: payment.source || 'bill-payment',
        createdAt: paidAt,
      }
      transaction.set(paymentRef, transactionPayload)
    } else if (paymentRef) {
      const currentState = getTransactionState(currentPayment, {}, { useStoredApplied: true })
      accountBalanceApplied = currentState.accountBalanceApplied
      if (!accountBalanceApplied && paymentAccountId === accountId && settledDate <= today() && accountSnap?.exists()) {
        const account = accountSnap.data()
        transaction.update(accountRef, {
          balance: (Number(account.balance) || 0) + getAccountBalanceDelta(account, 'expense', settledAmount),
        })
        accountBalanceApplied = true
      }
      transaction.update(paymentRef, {
        billId: bill._id,
        billPeriodKey: period.key,
        paymentStatus: 'paid',
        accountId: paymentAccountId,
        accountBalanceLinked: Boolean(paymentAccountId),
        accountBalanceApplied,
        source: payment.source || currentPayment.source || 'bill-payment',
      })
    }

    if (transactionPayload && accountBalanceApplied && accountSnap?.exists()) {
      const account = accountSnap.data()
      transaction.update(accountRef, {
        balance: (Number(account.balance) || 0) + getAccountBalanceDelta(account, 'expense', amount),
      })
    }

    const expenseId = paymentRef ? paymentId : ''
    const periodRecord = {
      paidAt,
      amount: settledAmount,
      date: settledDate,
      accountId: paymentAccountId,
      expenseId,
      dueDate: period.dueDate,
    }
    transaction.set(billRef, {
      name: bill.name || billData.name || 'Bill',
      amount: Number(bill.amount ?? billData.amount) || amount,
      due: billDue,
      cat: bill.cat || billData.cat || 'Bills',
      subcat: bill.subcat || billData.subcat || 'Other',
      presetKey: bill.presetKey || billData.presetKey || '',
      freq: billFrequency,
      accountId: bill.accountId || billData.accountId || '',
      autoDeduct: Boolean(bill.autoDeduct ?? billData.autoDeduct),
      type: 'bill',
      paidPeriods: { ...paidPeriods, [period.key]: periodRecord },
      paid: true,
      paidAt,
      lastPaidPeriod: period.key,
      lastPaidExpenseId: expenseId,
    }, { merge: true })

    return { transactionId: expenseId, paidAt, paidPeriods: { ...paidPeriods, [period.key]: periodRecord } }
  })

  const expenseId = result.transactionId || ''
  const mergedPaidPeriods = result.paidPeriods || {}

  if (bill.originalDebtId) {
    try {
      await setDoc(doc(db, 'users', uid, 'debts', bill.originalDebtId), {
        paidPeriods: mergedPaidPeriods,
      }, { merge: true })
    } catch (err) {
      console.warn('Could not update original debt paidPeriods', err)
    }
  } else if (bill.accountId && String(bill._id).startsWith('virtual-acc-')) {
    try {
      await setDoc(doc(db, 'users', uid, 'accounts', bill.accountId), {
        paidPeriods: mergedPaidPeriods,
      }, { merge: true })
    } catch (err) {
      console.warn('Could not update virtual account paidPeriods', err)
    }
  }

  return { transactionId: expenseId, paidAt: result.paidAt, period }
}

// The collection supplies a fallback for old records that predate the type field.
function getStoredTransaction(snapshot, col) {
  const stored = snapshot.data()
  return { ...stored, type: stored.type || (col === 'income' ? 'income' : 'expense') }
}

async function readLinkedAccounts(transaction, uid, accountIds) {
  const ids = [...new Set(accountIds.filter(Boolean))]
  const accounts = await Promise.all(ids.map(async id => {
    const ref = getAccountRef(uid, id)
    const snapshot = await transaction.get(ref)
    return [id, { ref, snapshot }]
  }))
  return new Map(accounts)
}

function writeFreshAccountAdjustments(transaction, adjustments, linkedAccounts) {
  adjustments.forEach((delta, id) => {
    const entry = linkedAccounts.get(id)
    if (!delta || !entry?.snapshot.exists()) return
    transaction.update(entry.ref, {
      balance: (Number(entry.snapshot.data().balance) || 0) + delta,
    })
  })
}

export async function fsUpdateTransaction(uid, col, currentTx, data, accounts = []) {
  // The caller's transaction/account objects may be stale after an edit on another
  // device. Derive both reversal and new impact from the committed snapshot.
  const transactionRef = doc(db, 'users', uid, col, currentTx._id)
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(transactionRef)
    if (!snapshot.exists()) throw new Error('Transaction no longer exists.')

    const stored = getStoredTransaction(snapshot, col)
    const previous = getTransactionState(stored, {}, { useStoredApplied: true })
    const next = getTransactionState(stored, data)
    const linkedAccounts = await readLinkedAccounts(transaction, uid, [
      previous.accountBalanceApplied ? previous.accountId : '',
      next.accountBalanceApplied ? next.accountId : '',
    ])
    const previousAccount = linkedAccounts.get(previous.accountId)?.snapshot
    const nextAccount = linkedAccounts.get(next.accountId)?.snapshot
    // Keep the link intent, but don't mark a transaction applied to a missing account.
    const nextApplied = Boolean(next.accountBalanceApplied && nextAccount?.exists())
    const adjustments = new Map()

    if (previous.accountBalanceApplied && previousAccount?.exists()) {
      queueAccountAdjustment(adjustments, previous.accountId,
        -getAccountBalanceDelta(previousAccount.data(), previous.type, previous.amount))
    }

    if (nextApplied) {
      queueAccountAdjustment(adjustments, next.accountId,
        getAccountBalanceDelta(nextAccount.data(), next.type, next.amount))
    }

    transaction.update(transactionRef, {
      ...data,
      date: next.date,
      amount: next.amount,
      paymentStatus: next.paymentStatus,
      accountId: next.accountId,
      accountBalanceLinked: next.accountBalanceLinked,
      accountBalanceApplied: nextApplied,
    })
    writeFreshAccountAdjustments(transaction, adjustments, linkedAccounts)
  })
}


export async function fsSetTransactionPaymentStatus(uid, col, currentTx, paymentStatus, accounts = []) {
  const nextStatus = String(paymentStatus || '').toLowerCase() === 'unpaid' ? 'unpaid' : 'paid'
  return fsUpdateTransaction(uid, col, currentTx, { paymentStatus: nextStatus }, accounts)
}


// Legacy bills stored settlement markers under month keys or flattened fields.
// Resolve every possible alias for this occurrence, but only combine records
// that can be identified as the same settlement. Never consume another dated
// occurrence merely because it falls in the same month.
function getBillSettlement(bill, periodKey) {
  const dueDate = periodKey.match(/\d{4}-\d{2}-\d{2}$/)?.[0] || ''
  const monthKey = dueDate ? getMonthKey(dueDate) : (/^\d{4}-\d{2}$/.test(periodKey) ? periodKey : '')
  const referenceMonth = getBillPeriodInfo(bill).key === periodKey ? getMonthKey(today()) : monthKey
  const groups = new Map()
  const addRecord = (key, record) => {
    if (!key || !record) return
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(record)
  }
  Object.entries(bill.paidPeriods || {}).forEach(([key, record]) => addRecord(key, record))
  Object.entries(bill).forEach(([key, record]) => {
    if (key.startsWith('paidPeriods.')) addRecord(key.slice('paidPeriods.'.length), record)
  })
  if (bill.lastPaidPeriod) {
    addRecord(bill.lastPaidPeriod, {
      paidAt: bill.paidAt,
      ...(bill.lastPaidExpenseId ? { expenseId: bill.lastPaidExpenseId } : {}),
    })
  }

  const identity = records => ({
    ids: [...new Set(records.map(record => record?.expenseId).filter(Boolean))],
    times: [...new Set(records.map(record => Number(record?.paidAt)).filter(value => Number.isFinite(value) && value > 0))],
    explicitNoExpense: records.some(record => record && typeof record === 'object' && hasOwn(record, 'expenseId') && !record.expenseId),
  })
  const matchesMonth = record => Boolean(monthKey && (
    (record?.date && getMonthKey(record.date) === monthKey)
    || (record?.dueDate && getMonthKey(record.dueDate) === monthKey)
    || (record?.paidAt && getMonthKey(new Date(Number(record.paidAt))) === monthKey)
  ))
  const isDatedKey = key => /_\d{4}-\d{2}-\d{2}$/.test(key)
  const keys = [...groups.keys()].filter(key => key === periodKey
    || (monthKey && key === monthKey)
    || (referenceMonth && key === referenceMonth)
    || (dueDate && key === `monthly_${dueDate}`)
    || (!isDatedKey(key) && groups.get(key).some(matchesMonth)))
  const records = keys.flatMap(key => groups.get(key))
  const firstIdentity = identity(records)
  // A transaction may itself preserve a bare month alias. Include a dated
  // marker in that month only if it explicitly identifies the very same payment.
  if (!dueDate && monthKey) {
    for (const [key, group] of groups) {
      if (keys.includes(key) || !isDatedKey(key) || getMonthKey(key.slice(-10)) !== monthKey) continue
      const candidate = identity(group)
      if (candidate.ids.some(id => firstIdentity.ids.includes(id)) ||
          candidate.times.some(time => firstIdentity.times.includes(time))) {
        keys.push(key)
        records.push(...group)
      }
    }
  }

  const paidMonth = bill.paidAt ? getMonthKey(new Date(Number(bill.paidAt))) : ''
  const legacySummary = !bill.lastPaidPeriod && bill.paid && paidMonth
    && (paidMonth === monthKey || paidMonth === referenceMonth)
  if (legacySummary) records.push({
    paidAt: bill.paidAt,
    ...(bill.lastPaidExpenseId ? { expenseId: bill.lastPaidExpenseId } : {}),
  })
  const resolved = identity(records)
  // Each distinct alias must share a positive identifier (expense ID or
  // payment timestamp), directly or transitively, with the same settlement.
  const identities = keys.map(key => identity(groups.get(key)))
  if (legacySummary && keys.length) identities.push(identity([{
    paidAt: bill.paidAt,
    ...(bill.lastPaidExpenseId ? { expenseId: bill.lastPaidExpenseId } : {}),
  }]))
  const connected = new Set(identities.length ? [0] : [])
  for (let pass = 0; pass < identities.length; pass++) {
    identities.forEach((candidate, index) => {
      if (connected.has(index)) return
      if ([...connected].some(matchedIndex => {
        const matched = identities[matchedIndex]
        return candidate.ids.some(id => matched.ids.includes(id))
          || candidate.times.some(time => matched.times.includes(time))
      })) connected.add(index)
    })
  }
  const distinctAliasConflict = connected.size !== identities.length
  const expenseIds = resolved.ids
  const elsewhere = [...groups].some(([key, group]) => !keys.includes(key)
    && identity(group).ids.some(id => expenseIds.includes(id)))
  return {
    exists: keys.length > 0 || Boolean(legacySummary),
    keys,
    expenseIds,
    allExpenseIds: [...new Set([...groups.values()].flatMap(group => identity(group).ids).concat(expenseIds))],
    expenseId: expenseIds[0] || '',
    paidAt: resolved.times[0] || 0,
    conflict: resolved.ids.length > 1 || resolved.times.length > 1
      || (resolved.explicitNoExpense && expenseIds.length > 0) || distinctAliasConflict || elsewhere,
    explicitNoExpense: resolved.explicitNoExpense,
    isLastPaidPeriod: keys.includes(bill.lastPaidPeriod),
    legacySummary: Boolean(legacySummary),
  }
}

function unlinkBillPayment(transaction, billRef, billData, periodKey, expenseId, settlement = getBillSettlement(billData, periodKey)) {
  // A later replacement payment must not be invalidated by deleting an old expense.
  if (!settlement.exists || settlement.conflict) return false
  if ((settlement.expenseId || settlement.explicitNoExpense) && settlement.expenseId !== expenseId) return false

  const nested = billData.paidPeriods && typeof billData.paidPeriods === 'object'
    ? { ...billData.paidPeriods }
    : {}
  settlement.keys.forEach(key => delete nested[key])
  const updates = { paidPeriods: nested }
  if (settlement.isLastPaidPeriod || settlement.legacySummary) {
    const periods = getBillPaidPeriods(billData)
    settlement.keys.forEach(key => delete periods[key])
    const latest = Object.entries(periods)
      .filter(([, record]) => Boolean(record))
      .sort(([keyA, a], [keyB, b]) => (Number(b?.paidAt) || 0) - (Number(a?.paidAt) || 0) || keyB.localeCompare(keyA))[0]
    updates.paid = Boolean(latest)
    updates.paidAt = latest?.[1]?.paidAt || 0
    updates.lastPaidPeriod = latest?.[0] || ''
    updates.lastPaidExpenseId = latest?.[1]?.expenseId || ''
  }

  transaction.update(billRef, updates)
  for (const key of settlement.keys) {
    const flattenedKey = `paidPeriods.${key}`
    if (hasOwn(billData, flattenedKey)) {
      transaction.update(billRef, new FieldPath(flattenedKey), deleteField())
    }
  }
  return true
}

// A bill may have been settled without creating an expense. Undo the precise
// observed settlement in one transaction in either case, never a newer payment.
export async function fsUndoBillPayment(uid, bill, periodKey) {
  const expected = getBillSettlement(bill, periodKey)
  const changed = 'Bill payment changed. Review the current payment before undoing.'
  if (!expected.exists || expected.conflict) throw new Error(changed)

  const billRef = doc(db, 'users', uid, 'bills', bill._id)
  return runTransaction(db, async transaction => {
    const billSnapshot = await transaction.get(billRef)
    if (!billSnapshot.exists()) return false
    const billData = billSnapshot.data()
    const settlement = getBillSettlement(billData, periodKey)
    if (!settlement.exists) return false
    if (settlement.conflict || settlement.expenseId !== expected.expenseId || settlement.paidAt !== expected.paidAt) {
      throw new Error(changed)
    }

    const expenseRef = settlement.expenseId ? doc(db, 'users', uid, 'expenses', settlement.expenseId) : null
    const expenseSnapshot = expenseRef ? await transaction.get(expenseRef) : null
    const stored = expenseSnapshot?.exists() ? getStoredTransaction(expenseSnapshot, 'expenses') : null
    if (stored && ((stored.billId && stored.billId !== bill._id) ||
      (stored.billPeriodKey && stored.billPeriodKey !== periodKey && !settlement.keys.includes(stored.billPeriodKey)))) throw new Error(changed)
    const current = stored ? getTransactionState(stored, {}, { useStoredApplied: true }) : null
    const linkedAccounts = await readLinkedAccounts(transaction, uid, [
      current?.accountBalanceApplied ? current.accountId : '',
    ])
    const accountSnapshot = linkedAccounts.get(current?.accountId)?.snapshot
    const adjustments = new Map()
    if (current?.accountBalanceApplied && accountSnapshot?.exists()) {
      queueAccountAdjustment(adjustments, current.accountId,
        -getAccountBalanceDelta(accountSnapshot.data(), current.type, current.amount))
    }

    if (!unlinkBillPayment(transaction, billRef, billData, periodKey, settlement.expenseId, settlement)) throw new Error(changed)
    if (expenseSnapshot?.exists()) transaction.delete(expenseRef)
    writeFreshAccountAdjustments(transaction, adjustments, linkedAccounts)
    return true
  })
}

export async function fsDeleteTransaction(uid, col, tx, accounts = []) {
  const transactionRef = doc(db, 'users', uid, col, tx._id)
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(transactionRef)
    // Repeated or concurrent deletion cannot reverse the same balance twice.
    if (!snapshot.exists()) return

    const stored = getStoredTransaction(snapshot, col)
    const current = getTransactionState(stored, {}, { useStoredApplied: true })
    const linkedAccounts = await readLinkedAccounts(transaction, uid, [
      current.accountBalanceApplied ? current.accountId : '',
    ])
    const accountSnapshot = linkedAccounts.get(current.accountId)?.snapshot
    const billRef = col === 'expenses' && stored.billId && stored.billPeriodKey
      ? doc(db, 'users', uid, 'bills', stored.billId)
      : null
    const billSnapshot = billRef ? await transaction.get(billRef) : null
    const adjustments = new Map()

    // All transaction reads are complete before any writes are issued.
    if (current.accountBalanceApplied && accountSnapshot?.exists()) {
      queueAccountAdjustment(adjustments, current.accountId,
        -getAccountBalanceDelta(accountSnapshot.data(), current.type, current.amount))
    }

    if (billSnapshot?.exists()) {
      const billData = billSnapshot.data()
      const settlement = getBillSettlement(billData, stored.billPeriodKey)
      if (!unlinkBillPayment(transaction, billRef, billData, stored.billPeriodKey, snapshot.id, settlement)
          && settlement.allExpenseIds.includes(snapshot.id)) {
        throw new Error('Linked bill settlement is ambiguous. Review the payment before deleting.')
      }
    }
    transaction.delete(transactionRef)
    writeFreshAccountAdjustments(transaction, adjustments, linkedAccounts)
  })
}


export async function fsSyncDueLinkedTransactions(uid, transactions = [], accounts = []) {
  const accountLookup = buildAccountLookup(accounts)
  const candidates = transactions.filter(tx => tx?._id && !tx.accountBalanceApplied)
  if (!candidates.length) return 0

  return runTransaction(db, async transaction => {
    const snapshots = await Promise.all(candidates.map(tx => {
      const col = tx.type === 'transfer' ? 'transfers' : tx.type === 'income' ? 'income' : 'expenses'
      return transaction.get(doc(db, 'users', uid, col, tx._id))
    }))
    const dueTransactions = candidates.flatMap((candidate, index) => {
      const snapshot = snapshots[index]
      if (!snapshot.exists()) return []
      const current = { ...snapshot.data(), _id: candidate._id, type: candidate.type }
      if (current.accountBalanceApplied) return []
      if (current.type === 'transfer') {
        return normalizeDate(current.date) && normalizeDate(current.date) <= today() && current.fromAccountId && current.toAccountId
          ? [current]
          : []
      }
      return current.accountBalanceLinked && current.accountId && shouldAffectCurrentAccountBalance(current, today())
        ? [current]
        : []
    })
    if (!dueTransactions.length) return 0

    const accountIds = new Set(dueTransactions.flatMap(tx => tx.type === 'transfer'
      ? [tx.fromAccountId, tx.toAccountId]
      : [tx.accountId]))
    const accountRefs = new Map([...accountIds].filter(Boolean).map(id => [id, getAccountRef(uid, id)]))
    const accountSnapshots = new Map()
    for (const [id, ref] of accountRefs) accountSnapshots.set(id, await transaction.get(ref))
    const applicableTransactions = dueTransactions.filter(tx => tx.type === 'transfer'
      ? accountSnapshots.get(tx.fromAccountId)?.exists() && accountSnapshots.get(tx.toAccountId)?.exists()
      : accountSnapshots.get(tx.accountId)?.exists())
    if (!applicableTransactions.length) return 0

    const adjustments = new Map()
    applicableTransactions.forEach(tx => {
      const col = tx.type === 'transfer' ? 'transfers' : tx.type === 'income' ? 'income' : 'expenses'
      transaction.update(doc(db, 'users', uid, col, tx._id), { accountBalanceApplied: true })
      if (tx.type === 'transfer') {
        queueAccountAdjustment(adjustments, tx.fromAccountId, getTransferOutDelta(accountLookup.get(tx.fromAccountId), tx.amount))
        queueAccountAdjustment(adjustments, tx.toAccountId, getTransferInDelta(accountLookup.get(tx.toAccountId), tx.amount))
      } else {
        queueAccountAdjustment(adjustments, tx.accountId, getAccountBalanceDelta(accountLookup.get(tx.accountId), tx.type, tx.amount))
      }
    })

    adjustments.forEach((delta, accountId) => {
      const accountSnapshot = accountSnapshots.get(accountId)
      if (!accountSnapshot?.exists()) return
      transaction.update(accountRefs.get(accountId), {
        balance: (Number(accountSnapshot.data().balance) || 0) + delta,
      })
    })
    return applicableTransactions.length
  })
}

