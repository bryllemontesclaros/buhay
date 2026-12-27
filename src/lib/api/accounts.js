import { db, storage } from '../firebase'
import {
  collection, addDoc, deleteDoc, updateDoc, setDoc, deleteField,
  doc, query, orderBy, onSnapshot, getDoc, getDocs, writeBatch, increment, runTransaction
} from 'firebase/firestore'
import { deleteObject, ref as storageRef, uploadBytes } from 'firebase/storage'
import { getAccountBalanceDelta, shouldAffectCurrentAccountBalance } from '../finance'
import { getBillPeriodInfo } from '../bills'
import { normalizeDate, today } from '../utils'

import {
  userCol, fsAdd, fsUpdate, fsDel,
  chunkList, getAccountRef, buildAccountLookup, queueAccountAdjustment,
  hasOwn, getTransactionState, applyAccountAdjustments,
  getTransferOutDelta, getTransferInDelta
} from './core'

export async function fsDeleteAccountAndUnlinkTransactions(uid, accountId, data = {}) {
  if (!accountId) return

  const batchOps = []

  // 1. Gather income/expenses to unlink
  ;['income', 'expenses'].forEach(col => {
    const list = Array.isArray(data[col]) ? data[col] : []
    list.forEach(tx => {
      if (tx?._id && tx.accountId === accountId) {
        batchOps.push({
          type: 'update',
          col,
          id: tx._id,
          payload: {
            accountId: '',
            accountBalanceLinked: false,
            accountBalanceApplied: false,
          }
        })
      }
    })
  })

  // 2. Gather transfers to unlink/update
  const transfersList = Array.isArray(data.transfers) ? data.transfers : []
  transfersList.forEach(tx => {
    if (tx?._id && (tx.fromAccountId === accountId || tx.toAccountId === accountId)) {
      const updateData = {}
      if (tx.fromAccountId === accountId) {
        updateData.fromAccountId = ''
        updateData.fromAccountName = ''
      }
      if (tx.toAccountId === accountId) {
        updateData.toAccountId = ''
        updateData.toAccountName = ''
      }
      batchOps.push({
        type: 'update',
        col: 'transfers',
        id: tx._id,
        payload: updateData
      })
    }
  })

  // 3. Gather concrete debts to delete
  const debtsList = Array.isArray(data.debts) ? data.debts : []
  debtsList.forEach(d => {
    if (d?._id && d.accountId === accountId) {
      batchOps.push({
        type: 'delete',
        col: 'debts',
        id: d._id
      })
    }
  })

  if (!batchOps.length) {
    await deleteDoc(doc(db, 'users', uid, 'accounts', accountId))
    return
  }

  const chunks = chunkList(batchOps, 450)
  for (let index = 0; index < chunks.length; index += 1) {
    const batch = writeBatch(db)
    chunks[index].forEach(op => {
      const docRef = doc(db, 'users', uid, op.col, op.id)
      if (op.type === 'update') {
        batch.update(docRef, op.payload)
      } else {
        batch.delete(docRef)
      }
    })
    if (index === chunks.length - 1) {
      batch.delete(doc(db, 'users', uid, 'accounts', accountId))
    }
    await batch.commit()
  }
}

// Keep individual recorded transfers so reversing one cannot clear another
// payment for the same due period. Preserve pre-existing legacy markers.
function unpackDebtPeriod(marker) {
  if (!marker || typeof marker !== 'object' || Array.isArray(marker)) {
    return { linked: [], legacy: marker ?? null }
  }
  if (Array.isArray(marker.linkedPayments)) {
    const linked = marker.linkedPayments
    if (linked.some(row => !row?.transferId || !Number.isFinite(row.amount) || row.amount <= 0 || !normalizeDate(row.date)) || new Set(linked.map(row => row.transferId)).size !== linked.length) throw new Error('Debt payment history is ambiguous. Review this period before changing it.')
    return { linked, legacy: marker.legacyMarker ?? null }
  }
  if (marker.transferId) return { linked: [{ transferId: marker.transferId, amount: marker.amount, date: marker.date }], legacy: null }
  return { linked: [], legacy: marker }
}

function packDebtPeriod(linked, legacy) {
  if (!linked.length) return legacy
  const latest = linked[linked.length - 1]
  return { ...latest, linkedPayments: linked, ...(legacy !== null ? { legacyMarker: legacy } : {}) }
}

export async function fsTransferAccounts(uid, transfer = {}, accounts = []) {
  const amount = Number(transfer.amount)
  const fromAccountId = transfer.fromAccountId || ''
  const toAccountId = transfer.toAccountId || ''
  const date = normalizeDate(transfer.date) || today()
  if (!uid || !fromAccountId || !toAccountId || fromAccountId === toAccountId) throw new Error('Transfer needs two different accounts.')
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Transfer amount must be greater than zero.')
  const transferRef = transfer.operationId ? doc(db, 'users', uid, 'transfers', transfer.operationId) : doc(userCol(uid, 'transfers'))
  const fromRef = getAccountRef(uid, fromAccountId), toRef = getAccountRef(uid, toAccountId)
  const accountBalanceApplied = date <= today(), desc = transfer.desc || 'transfer', source = transfer.source || 'manual'
  const payment = transfer.debtPayment, periodKey = payment?.periodKey
  const debtRef = payment?.debtId ? doc(db, 'users', uid, 'debts', payment.debtId) : null
  if (payment && (!/^\d{4}-\d{2}(?:-\d{2})?$/.test(periodKey || '') || !accountBalanceApplied)) throw new Error('Choose a valid payment date and period.')
  return runTransaction(db, async tx => {
    const existing = await tx.get(transferRef)
    if (existing.exists()) {
      const old = existing.data()
      if (old.amount !== amount || old.date !== date || old.fromAccountId !== fromAccountId || old.toAccountId !== toAccountId || old.desc !== desc || old.source !== source || (old.debtId || '') !== (payment?.debtId || '') || (old.debtPeriodKey || '') !== (periodKey || '')) throw new Error('Transfer retry does not match the original transfer.')
      return transferRef
    }
    const [fromSnap, toSnap] = await Promise.all([tx.get(fromRef), tx.get(toRef)])
    const debtSnap = debtRef ? await tx.get(debtRef) : null
    if (!fromSnap.exists() || !toSnap.exists()) throw new Error('Transfer account no longer exists.')
    const fromAccount = fromSnap.data(), toAccount = toSnap.data()
    const fromBalance = Number(fromAccount.balance), toBalance = Number(toAccount.balance)
    if (!Number.isFinite(fromBalance) || !Number.isFinite(toBalance)) throw new Error('Review account balances before transferring.')
    let paymentMetadata = {}
    if (payment) {
      if (source !== 'debt-payment' || fromAccount.type === 'Credit Card') throw new Error('Choose a valid payment account.')
      if (!debtRef && toAccount.type !== 'Credit Card') throw new Error('Linked card no longer exists.')
      if (debtRef && (!debtSnap.exists() || debtSnap.data().accountId !== toAccountId)) throw new Error('Linked debt changed. Review the payment.')
      const markerRef = debtRef || toRef, markerSource = debtRef ? debtSnap.data() : toAccount
      const previous = unpackDebtPeriod(markerSource.paidPeriods?.[periodKey])
      const paidPeriods = { ...(markerSource.paidPeriods || {}), [periodKey]: packDebtPeriod([...previous.linked, { date, amount, transferId: transferRef.id }], previous.legacy) }
      let debtBalanceDelta = 0
      if (debtRef) {
        const balance = Number(markerSource.balance)
        if (!Number.isFinite(balance) || balance < 0) throw new Error('Review debt balance before recording payment.')
        debtBalanceDelta = Math.min(balance, amount)
        tx.update(markerRef, { balance: balance - debtBalanceDelta, paidPeriods })
      } else tx.update(markerRef, { paidPeriods })
      paymentMetadata = { debtId: payment.debtId || '', debtPeriodKey: periodKey, debtBalanceDelta }
    }
    if (accountBalanceApplied) {
      tx.update(fromRef, { balance: fromBalance + getTransferOutDelta(fromAccount, amount) })
      tx.update(toRef, { balance: toBalance + getTransferInDelta(toAccount, amount) })
    }
    tx.set(transferRef, { amount, date, fromAccountId, fromAccountName: fromAccount.name || '', toAccountId, toAccountName: toAccount.name || '', desc, type: 'transfer', accountBalanceApplied, source, createdAt: Date.now(), ...paymentMetadata })
    return transferRef
  })
}
export async function fsRecordLedgerDebtPayment(uid, debtId, payment) {
  const ref = doc(db, 'users', uid, 'debts', debtId), amount = Number(payment.amount)
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a valid payment amount.')
  return runTransaction(db, async tx => {
    const snap = await tx.get(ref)
    if (!snap.exists() || snap.data().accountId) throw new Error('Debt changed. Reopen it before recording payment.')
    const debt = snap.data(), old = debt.paidPeriods?.[payment.periodKey]
    if (old?.operationId === payment.operationId) {
      if (old.amount !== amount || old.date !== payment.date) throw new Error('Payment retry does not match the original.')
      return
    }
    const balance = Number(debt.balance)
    if (!Number.isFinite(balance) || balance !== Number(payment.expectedBalance)) throw new Error('Debt balance changed. Reopen it before recording payment.')
    tx.update(ref, { balance: Math.max(0, balance - amount), paidPeriods: { ...(debt.paidPeriods || {}), [payment.periodKey]: { amount, date: payment.date, operationId: payment.operationId } } })
  })
}
export async function fsDeleteTransfer(uid, transfer, accounts = [], goals = []) {
  if (!uid || !transfer?._id) throw new Error('Transfer is required.')
  const transferRef = doc(db, 'users', uid, 'transfers', transfer._id)
  return runTransaction(db, async tx => {
    const snapshot = await tx.get(transferRef)
    if (!snapshot.exists()) return false
    const stored = snapshot.data(), amount = Number(stored.amount)
    if (['crypto_buy', 'crypto_sell'].includes(stored.type) || [stored.fromAccountId, stored.toAccountId].some(id => String(id || '').startsWith('crypto:'))) throw new Error('Crypto transfers cannot be safely reversed here. Review the holding and account in Crypto Portfolio before making a correction.')
    if (stored.source === 'debt-payment' && !stored.debtPeriodKey) throw new Error('This older debt payment has no reliable period link. Review the debt and account history before making a correction; it cannot be safely reversed here.')
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Invalid stored transfer amount.')
    const applied = stored.accountBalanceApplied !== false
    const goalId = stored.toGoalId || stored.fromGoalId, deposit = Boolean(stored.toGoalId)
    const goalRef = goalId ? doc(db, 'users', uid, 'goals', goalId) : null
    const debtRef = stored.debtId ? doc(db, 'users', uid, 'debts', stored.debtId) : null
    const debtSnap = debtRef ? await tx.get(debtRef) : null
    const ids = [...new Set([stored.fromAccountId, stored.toAccountId].filter(Boolean))]
    const entries = await Promise.all(ids.map(async id => { const ref = getAccountRef(uid,id); return { id, ref, snap: await tx.get(ref) } }))
    const goalSnap = goalRef ? await tx.get(goalRef) : null
    const adjust = (id,delta) => {
      if (!id || !applied) return
      const entry = entries.find(item => item.id === id)
      if (!entry?.snap.exists()) throw new Error('Linked account is missing. Review the transfer before deleting.')
      const balance = Number(entry.snap.data().balance)
      if (!Number.isFinite(balance)) throw new Error('Review account balance before deleting this transfer.')
      tx.update(entry.ref, { balance: balance + delta })
    }
    if (goalRef) {
      if (!goalSnap.exists() || !applied) throw new Error('Linked savings goal or balance status is ambiguous. Review before deleting.')
      const goal = goalSnap.data(), current = Number(goal.current), pocket = Number(goal.pocketBalance ?? 0), delta = deposit ? -amount : amount
      if (![current,pocket].every(Number.isFinite) || current + delta < -0.000001 || pocket + delta < -0.000001 || current < pocket) throw new Error('Reverse later savings transfers first; deleting this transfer would invalidate the goal balance.')
      adjust(deposit ? stored.fromAccountId : stored.toAccountId, -delta)
      tx.update(goalRef,{current: Math.max(0,current+delta),pocketBalance:Math.max(0,pocket+delta)})
    } else if (applied) {
      if (stored.fromAccountId && stored.fromAccountId === stored.toAccountId) throw new Error('Invalid transfer accounts.')
      adjust(stored.fromAccountId,amount); adjust(stored.toAccountId,-amount)
    }
    if (stored.debtPeriodKey) {
      if (stored.source !== 'debt-payment' || stored.type !== 'transfer' || !/^\d{4}-\d{2}(?:-\d{2})?$/.test(stored.debtPeriodKey)) throw new Error('Invalid stored debt payment metadata.')
      const recipient = entries.find(entry => entry.id === stored.toAccountId)
      const markerRef = debtRef || recipient?.ref, markerSnap = debtRef ? debtSnap : recipient?.snap
      if (!markerSnap?.exists() || debtRef && markerSnap.data().accountId !== stored.toAccountId) throw new Error('Linked debt payment changed. Review before deleting.')
      const markerSource = markerSnap.data()
      const marker = unpackDebtPeriod(markerSource.paidPeriods?.[stored.debtPeriodKey])
      if (marker.linked.some(payment => payment.transferId === transferRef.id)) {
        const remaining = marker.linked.filter(payment => payment.transferId !== transferRef.id)
        const replacement = packDebtPeriod(remaining, marker.legacy)
        const paidPeriods = { ...markerSource.paidPeriods }
        if (replacement === null) delete paidPeriods[stored.debtPeriodKey]
        else paidPeriods[stored.debtPeriodKey] = replacement
        tx.update(markerRef,{paidPeriods})
      } else {
        // Imported or overwritten marker may no longer prove the debt link;
        // never reverse only one side of an ambiguous debt payment.
        throw new Error('Debt period link changed. Review this payment before reversing it.')
      }
      if (debtRef) {
        const balance = Number(markerSource.balance), delta = Number(stored.debtBalanceDelta)
        if (![balance,delta].every(Number.isFinite) || delta < 0 || delta > amount) throw new Error('Review debt balance before reversing payment.')
        tx.update(debtRef,{balance:balance+delta})
      }
    }
    tx.delete(transferRef); return true
  })
}
export async function fsSetMonthStartBalance(uid, monthKey, amount) {
  return await setDoc(
    doc(db, 'users', uid, 'profile', 'main'),
    { monthStartBalances: { [monthKey]: Number(amount) || 0 } },
    { merge: true },
  )
}


export async function fsClearMonthStartBalance(uid, monthKey) {
  return await updateDoc(doc(db, 'users', uid, 'profile', 'main'), {
    [`monthStartBalances.${monthKey}`]: deleteField(),
  })
}


export async function fsSetDailyBalanceOverride(uid, dateKey, amount) {
  return await setDoc(
    doc(db, 'users', uid, 'profile', 'main'),
    { dailyBalanceOverrides: { [dateKey]: Number(amount) || 0 } },
    { merge: true },
  )
}


export async function fsClearDailyBalanceOverride(uid, dateKey) {
  return await updateDoc(doc(db, 'users', uid, 'profile', 'main'), {
    [`dailyBalanceOverrides.${dateKey}`]: deleteField(),
  })
}

async function fsLogBalanceOverride(uid, entry = {}) {
  if (!uid) return
  const payload = {
    action: entry.action || 'set',
    scope: entry.scope || 'buhay-closing-balance',
    source: entry.source || 'calendar',
    dateKey: entry.dateKey || '',
    amount: Number(entry.amount) || 0,
    createdAt: Date.now(),
  }
  await setDoc(doc(userCol(uid, 'balanceOverrideLog')), payload)
}


export async function fsSetDailyBalanceOverrideAudited(uid, dateKey, amount, meta = {}) {
  await fsSetDailyBalanceOverride(uid, dateKey, amount)
  await fsLogBalanceOverride(uid, { ...meta, action: 'set', dateKey, amount })
}


export async function fsClearDailyBalanceOverrideAudited(uid, dateKey, meta = {}) {
  await fsClearDailyBalanceOverride(uid, dateKey)
  await fsLogBalanceOverride(uid, { ...meta, action: 'clear', dateKey, amount: 0 })
}

