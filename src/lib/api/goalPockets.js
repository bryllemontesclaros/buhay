import { db } from '../firebase'
import { doc, runTransaction } from 'firebase/firestore'
import { normalizeDate, today } from '../utils'
import { userCol } from './core'

/**
 * Move real money between an account and a savings goal pocket.
 * direction = 'in'  -> account balance down, goal balance up
 * direction = 'out' -> goal balance down, account balance up
 * Saves a transfer record so History shows the move and delete can reverse it.
 */
export async function fsTransferGoal(uid, payload = {}) {
  const goalId = payload.goalId || '', accountId = payload.accountId || '', direction = payload.direction === 'out' ? 'out' : 'in'
  const amount = Number(payload.amount), date = normalizeDate(payload.date) || today()
  if (!uid || !goalId || !accountId) throw new Error('Choose an account and savings goal first.')
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than zero.')
  if (date > today()) throw new Error('Savings pocket transfers must be recorded on or before today.')
  const goalRef = doc(db,'users',uid,'goals',goalId), accountRef = doc(db,'users',uid,'accounts',accountId)
  const transferRef = payload.operationId ? doc(db,'users',uid,'transfers',payload.operationId) : doc(userCol(uid,'transfers'))
  return runTransaction(db, async tx => {
    const existing = await tx.get(transferRef)
    if (existing.exists()) {
      const old = existing.data(), matches = direction === 'in' ? old.toGoalId === goalId && old.fromAccountId === accountId : old.fromGoalId === goalId && old.toAccountId === accountId
      if (!matches || old.amount !== amount || old.date !== date || old.source !== 'goal') throw new Error('Transfer retry does not match the original savings transfer.')
      return transferRef
    }
    const [goalSnap,accountSnap] = await Promise.all([tx.get(goalRef),tx.get(accountRef)])
    if (!goalSnap.exists() || !accountSnap.exists()) throw new Error('Savings goal or account no longer exists.')
    const goal = goalSnap.data(), account = accountSnap.data()
    if (account.type === 'Credit Card') throw new Error('Choose a cash, bank, or e-wallet account.')
    const current = Number(goal.current), pocket = Number(goal.pocketBalance ?? 0), balance = Number(account.balance), target = Number(goal.target)
    if (![current,pocket,balance,target].every(Number.isFinite) || current < pocket || pocket < 0 || target <= 0) throw new Error('Review goal and account amounts.')
    if (direction === 'in' && (amount > balance + 0.000001 || amount > Math.max(0,target-current)+0.000001)) throw new Error('Amount exceeds available balance or remaining goal target.')
    if (direction === 'out' && amount > pocket + 0.000001) throw new Error('Only money moved from an account can be transferred out.')
    const delta = direction === 'in' ? amount : -amount, goalName = goal.name || 'Savings goal', accountName = account.name || 'Account'
    tx.update(accountRef,{balance:balance-delta})
    tx.update(goalRef,{current:Math.max(0,current+delta),pocketBalance:Math.max(0,pocket+delta)})
    const endpoints = direction === 'in' ? {fromAccountId:accountId,fromAccountName:accountName,toGoalId:goalId,toGoalName:goalName} : {fromGoalId:goalId,fromGoalName:goalName,toAccountId:accountId,toAccountName:accountName}
    tx.set(transferRef,{amount,date,...endpoints,desc:payload.desc || `Transfer ${direction === 'in' ? 'in to' : 'out from'} ${goalName}`,type:'transfer',accountBalanceApplied:true,source:'goal',createdAt:Date.now()})
    return transferRef
  })
}
export async function fsUpdateSavingsGoal(uid,goalId,changes,expectedCurrent) {
  const ref = doc(db,'users',uid,'goals',goalId)
  return runTransaction(db, async tx => {
    const snap = await tx.get(ref)
    if (!snap.exists()) throw new Error('Savings goal no longer exists.')
    const goal = snap.data()
    if (expectedCurrent !== undefined && Number(goal.current) !== Number(expectedCurrent)) throw new Error('Savings progress changed elsewhere. Reopen the goal and review the new amount.')
    const current = Number(changes.current ?? goal.current), target = Number(changes.target ?? goal.target), pocket = Number(goal.pocketBalance ?? 0)
    if (![current,target,pocket].every(Number.isFinite) || target <= 0 || pocket < 0 || current < pocket) throw new Error('Current saved cannot be less than money held in the goal. Transfer money out first.')
    const allowed = Object.fromEntries(Object.entries(changes).filter(([key]) => ['name','target','current','date','accountId','accountBalanceLinked'].includes(key)))
    if (allowed.accountId) { const account = await tx.get(doc(db,'users',uid,'accounts',allowed.accountId)); if (!account.exists() || account.data().type === 'Credit Card') throw new Error('Choose an available savings account.') }
    tx.update(ref,allowed)
  })
}
export async function fsDeleteSavingsGoal(uid,goalId) {
  const ref = doc(db,'users',uid,'goals',goalId)
  return runTransaction(db, async tx => {
    const snap = await tx.get(ref)
    if (!snap.exists()) return null
    const goal = snap.data()
    if (Number(goal.pocketBalance ?? 0) !== 0) throw new Error('Transfer money out of this goal before deleting it.')
    tx.delete(ref); return goal
  })
}
export async function fsCreateSavingsGoal(uid,payload,operationId) {
  if (!operationId) throw new Error('Savings goal operation is required.')
  const ref = doc(db,'users',uid,'goals',operationId)
  return runTransaction(db,async tx => {
    const existing = await tx.get(ref)
    if (existing.exists()) return ref
    const target = Number(payload.target), current = Number(payload.current)
    if (!payload.name?.trim() || !Number.isFinite(target) || target <= 0 || !Number.isFinite(current) || current < 0) throw new Error('Enter a valid savings goal.')
    if (payload.accountId) { const account = await tx.get(doc(db,'users',uid,'accounts',payload.accountId)); if (!account.exists() || account.data().type === 'Credit Card') throw new Error('Choose an available savings account.') }
    tx.set(ref,{...payload,target,current,pocketBalance:0,createdAt:Date.now()}); return ref
  })
}
