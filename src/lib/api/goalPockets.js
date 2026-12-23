import { db } from '../firebase'
import { doc, getDoc, increment, writeBatch } from 'firebase/firestore'
import { normalizeDate, today } from '../utils'
import { userCol } from './core'

/**
 * Move real money between an account and a savings goal pocket.
 * direction = 'in'  -> account balance down, goal balance up
 * direction = 'out' -> goal balance down, account balance up
 * Saves a transfer record so History shows the move and delete can reverse it.
 */
export async function fsTransferGoal(uid, payload = {}) {
  const goalId = payload.goalId || ''
  const accountId = payload.accountId || ''
  const direction = payload.direction === 'out' ? 'out' : 'in'
  const amount = Number(payload.amount) || 0
  const date = normalizeDate(payload.date) || today()

  if (!uid) throw new Error('User is required.')
  if (!goalId) throw new Error('Savings goal not found.')
  if (!accountId) throw new Error('Choose an account first.')
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than zero.')

  const [goalSnap, accountSnap] = await Promise.all([
    getDoc(doc(db, 'users', uid, 'goals', goalId)),
    getDoc(doc(db, 'users', uid, 'accounts', accountId)),
  ])
  if (!goalSnap.exists()) throw new Error('Savings goal not found.')
  if (!accountSnap.exists()) throw new Error('Account not found.')

  const goal = goalSnap.data() || {}
  const account = accountSnap.data() || {}
  if (account.type === 'Credit Card') throw new Error('Choose a cash, bank, or e-wallet account.')

  const goalName = goal.name || 'Savings goal'
  const accountName = account.name || 'Account'
  const current = Number(goal.current) || 0
  const pocketBalance = Number(goal.pocketBalance) || 0
  const accountBalance = Number(account.balance) || 0
  const target = Number(goal.target) || 0

  if (direction === 'in') {
    if (amount > accountBalance + 0.000001) {
      throw new Error(`Not enough balance in ${accountName}.`)
    }
    if (target > 0 && amount > Math.max(0, target - current) + 0.000001) {
      throw new Error('Amount is more than this goal still needs.')
    }
  } else if (amount > pocketBalance + 0.000001) {
    throw new Error('Only money moved from an account can be transferred out.')
  }

  const transferRef = doc(userCol(uid, 'transfers'))
  const batch = writeBatch(db)
  const accountRef = doc(db, 'users', uid, 'accounts', accountId)
  const goalRef = doc(db, 'users', uid, 'goals', goalId)

  if (direction === 'in') {
    batch.update(accountRef, { balance: increment(-amount) })
    batch.update(goalRef, {
      current: increment(amount),
      pocketBalance: increment(amount),
    })
    batch.set(transferRef, {
      amount,
      date,
      fromAccountId: accountId,
      fromAccountName: accountName,
      toGoalId: goalId,
      toGoalName: goalName,
      desc: payload.desc || `Transfer in to ${goalName}`,
      type: 'transfer',
      accountBalanceApplied: date <= today(),
      source: 'goal',
      createdAt: Date.now(),
    })
  } else {
    batch.update(accountRef, { balance: increment(amount) })
    batch.update(goalRef, {
      current: increment(-amount),
      pocketBalance: increment(-amount),
    })
    batch.set(transferRef, {
      amount,
      date,
      fromGoalId: goalId,
      fromGoalName: goalName,
      toAccountId: accountId,
      toAccountName: accountName,
      desc: payload.desc || `Transfer out from ${goalName}`,
      type: 'transfer',
      accountBalanceApplied: date <= today(),
      source: 'goal',
      createdAt: Date.now(),
    })
  }

  await batch.commit()
  return transferRef
}
