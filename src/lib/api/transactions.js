import { db, storage } from '../firebase'
import {
  collection, addDoc, deleteDoc, updateDoc, setDoc, deleteField,
  doc, query, orderBy, onSnapshot, getDoc, getDocs, writeBatch, runTransaction
} from 'firebase/firestore'
import { deleteObject, ref as storageRef, uploadBytes } from 'firebase/storage'
import { getAccountBalanceDelta, shouldAffectCurrentAccountBalance } from '../finance'
import { getBillPeriodInfo } from '../bills'
import { normalizeDate, today } from '../utils'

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
      const accountRef = shouldApply ? getAccountRef(uid, state.accountId) : null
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

  const amount = Number(payment.amount || bill.amount) || 0
  const date = normalizeDate(payment.date) || today()
  if (!amount || amount <= 0) throw new Error('Payment amount must be greater than zero.')
  if (!date) throw new Error('Payment date is required.')

  const period = getBillPeriodInfo(bill, payment.periodReferenceDate || today())
  const requestedAccountId = payment.accountId || bill.accountId || ''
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
        && (!requestedAccountId || !tx.accountId || tx.accountId === requestedAccountId)
      ))
  }

  const accountId = existingPayment?.accountId || payment.accountId || bill.accountId || ''
  const paidAt = Date.now()
  const billRef = doc(db, 'users', uid, 'bills', bill._id)
  const paymentId = existingPayment?._id || `bill-${encodeURIComponent(bill._id)}-${encodeURIComponent(period.key)}`
  const paymentRef = payment.skipExpense ? null : doc(db, 'users', uid, 'expenses', paymentId)
  const paymentDate = date
  const existingPaymentDate = normalizeDate(existingPayment?.date)
  const shouldApplyBalance = Boolean(accountId && (
    paymentDate <= today() || (existingPaymentDate && existingPaymentDate <= today())
  ))
  const accountRef = shouldApplyBalance ? getAccountRef(uid, accountId) : null

  const result = await runTransaction(db, async transaction => {
    const billSnap = await transaction.get(billRef)
    const paymentSnap = paymentRef ? await transaction.get(paymentRef) : null
    const accountSnap = accountRef ? await transaction.get(accountRef) : null
    const billData = billSnap.exists() ? billSnap.data() : {}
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
    const paymentAccountId = currentPayment?.accountId || payment.accountId || accountId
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
      due: Number(bill.due ?? billData.due) || 1,
      cat: bill.cat || billData.cat || 'Bills',
      subcat: bill.subcat || billData.subcat || 'Other',
      presetKey: bill.presetKey || billData.presetKey || '',
      freq: bill.freq || billData.freq || 'monthly',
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

export async function fsUpdateTransaction(uid, col, currentTx, data, accounts = []) {
  const accountLookup = buildAccountLookup(accounts)
  const previous = getTransactionState(currentTx, {}, { useStoredApplied: true })
  const next = getTransactionState(currentTx, data)
  const adjustments = new Map()
  const batch = writeBatch(db)

  if (previous.accountBalanceApplied && previous.accountId) {
    const previousAccount = accountLookup.get(previous.accountId)
    if (previousAccount) {
      queueAccountAdjustment(adjustments, previous.accountId, -getAccountBalanceDelta(previousAccount, previous.type, previous.amount))
    }
  }

  if (next.accountBalanceApplied && next.accountId) {
    const nextAccount = accountLookup.get(next.accountId)
    if (nextAccount) {
      queueAccountAdjustment(adjustments, next.accountId, getAccountBalanceDelta(nextAccount, next.type, next.amount))
    }
  }

  batch.update(doc(db, 'users', uid, col, currentTx._id), {
    ...data,
    date: next.date,
    amount: next.amount,
    paymentStatus: next.paymentStatus,
    accountId: next.accountId,
    accountBalanceLinked: next.accountBalanceLinked,
    accountBalanceApplied: next.accountBalanceApplied,
  })
  applyAccountAdjustments(batch, uid, adjustments, accountLookup)
  await batch.commit()
}


export async function fsSetTransactionPaymentStatus(uid, col, currentTx, paymentStatus, accounts = []) {
  const nextStatus = String(paymentStatus || '').toLowerCase() === 'unpaid' ? 'unpaid' : 'paid'
  return fsUpdateTransaction(uid, col, currentTx, { paymentStatus: nextStatus }, accounts)
}


export async function fsDeleteTransaction(uid, col, tx, accounts = []) {
  const accountLookup = buildAccountLookup(accounts)
  const current = getTransactionState(tx, {}, { useStoredApplied: true })
  const adjustments = new Map()
  const batch = writeBatch(db)

  if (current.accountBalanceApplied && current.accountId) {
    const account = accountLookup.get(current.accountId)
    if (account) {
      queueAccountAdjustment(adjustments, current.accountId, -getAccountBalanceDelta(account, current.type, current.amount))
    }
  }

  if (col === 'expenses' && tx.billId && tx.billPeriodKey) {
    const billRef = doc(db, 'users', uid, 'bills', tx.billId)
    const billSnap = await getDoc(billRef)
    if (billSnap.exists()) {
      batch.update(billRef, {
        [`paidPeriods.${tx.billPeriodKey}`]: deleteField(),
        paid: false,
        paidAt: 0,
        lastPaidPeriod: '',
        lastPaidExpenseId: '',
      })
    }
  }

  batch.delete(doc(db, 'users', uid, col, tx._id))
  applyAccountAdjustments(batch, uid, adjustments, accountLookup)
  await batch.commit()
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

