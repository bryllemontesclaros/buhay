import { db, storage } from '../firebase'
import {
  collection, addDoc, deleteDoc, updateDoc, setDoc, deleteField,
  doc, query, orderBy, onSnapshot, getDoc, getDocs, writeBatch, increment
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

export async function fsTransferAccounts(uid, transfer = {}, accounts = []) {
  const amount = Number(transfer.amount) || 0
  const fromAccountId = transfer.fromAccountId || ''
  const toAccountId = transfer.toAccountId || ''
  const date = normalizeDate(transfer.date) || today()
  if (!uid) throw new Error('User is required.')
  if (!amount || amount <= 0) throw new Error('Transfer amount must be greater than zero.')
  if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) throw new Error('Transfer needs two different accounts.')

  const accountLookup = buildAccountLookup(accounts)
  const fromAccount = accountLookup.get(fromAccountId)
  const toAccount = accountLookup.get(toAccountId)
  if (!fromAccount || !toAccount) throw new Error('Transfer account not found.')

  const transferRef = doc(userCol(uid, 'transfers'))
  const batch = writeBatch(db)
  const accountBalanceApplied = date <= today()
  if (accountBalanceApplied) {
    batch.update(getAccountRef(uid, fromAccountId), { balance: increment(getTransferOutDelta(fromAccount, amount)) })
    batch.update(getAccountRef(uid, toAccountId), { balance: increment(getTransferInDelta(toAccount, amount)) })
  }
  batch.set(transferRef, {
    amount,
    date,
    fromAccountId,
    fromAccountName: fromAccount.name || '',
    toAccountId,
    toAccountName: toAccount.name || '',
    desc: transfer.desc || 'transfer',
    type: 'transfer',
    accountBalanceApplied,
    source: transfer.source || 'manual',
    createdAt: Date.now(),
  })
  await batch.commit()
  return transferRef
}


export async function fsDeleteTransfer(uid, transfer, accounts = [], goals = []) {
  const accountLookup = buildAccountLookup(accounts)
  const fromAccountId = transfer.fromAccountId
  const toAccountId = transfer.toAccountId
  const amount = Number(transfer.amount) || 0
  const adjustments = new Map()
  const batch = writeBatch(db)
  const accountBalanceApplied = transfer.accountBalanceApplied !== false

  const fromAccount = accountLookup.get(fromAccountId)
  const toAccount = accountLookup.get(toAccountId)

  if (transfer.toGoalId || transfer.fromGoalId) {
    const isDeposit = Boolean(transfer.toGoalId)
    const goalId = transfer.toGoalId || transfer.fromGoalId
    const accountId = isDeposit ? fromAccountId : toAccountId
    const account = accountLookup.get(accountId)
    if (accountBalanceApplied && account) {
      queueAccountAdjustment(adjustments, accountId, isDeposit ? amount : -amount)
    }
    let goal = (Array.isArray(goals) ? goals : []).find(item => item?._id === goalId)
    if (!goal && goalId) {
      const goalSnap = await getDoc(doc(db, 'users', uid, 'goals', goalId))
      if (goalSnap.exists()) goal = goalSnap.data()
    }
    if (goal) {
      const current = Number(goal.current) || 0
      const pocketBalance = Number(goal.pocketBalance) || 0
      const delta = isDeposit ? -amount : amount
      batch.update(doc(db, 'users', uid, 'goals', goalId), {
        current: Math.max(0, current + delta),
        pocketBalance: Math.max(0, pocketBalance + delta),
      })
    }
  } else {
    if (accountBalanceApplied && fromAccount) {
      queueAccountAdjustment(adjustments, fromAccountId, -getTransferOutDelta(fromAccount, amount))
    }
    if (accountBalanceApplied && toAccount) {
      queueAccountAdjustment(adjustments, toAccountId, -getTransferInDelta(toAccount, amount))
    }
  }

  batch.delete(doc(db, 'users', uid, 'transfers', transfer._id))
  applyAccountAdjustments(batch, uid, adjustments, accountLookup)
  await batch.commit()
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

