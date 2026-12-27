import { useEffect, useMemo, useRef, useState } from 'react'
import { createOfflineTransactionId } from '../lib/offlineQueue'
import { getComposerSubmitId, tryBeginTransactionSubmit, endTransactionSubmit } from '../lib/transactionComposerState'
import ModalShell from '../components/ui/ModalShell'
import { fsAdd, fsTransferGoal, fsUpdateSavingsGoal, fsDeleteSavingsGoal, fsCreateSavingsGoal } from '../lib/firestore'
import { createAccountFeedback } from '../lib/appFeedback'
import { displayValue, fmt, formatDisplayDate, maskMoney, playTick, today } from '../lib/utils'
import { safeScrollIntoView } from '../lib/ui'
import styles from './Page.module.css'
import sStyles from './Savings.module.css'
import SwipeableCard from '../components/SwipeableCard'

const EMPTY_GOAL_FORM = {
  name: '',
  target: '',
  current: '',
  date: '',
  accountId: '',
}

const DEPOSIT_PRESETS = [500, 1000, 2500, 5000]

export default function Savings({
  user,
  data,
  profile = {},
  symbol,
  privacyMode = false,
  actionRequest = null,
  onActionHandled = () => {},
  hideHeader = false,
}) {
  const { confirmDeleteApp, notifyApp } = createAccountFeedback(user?.uid)
  const s = symbol || '₱'
  const accounts = Array.isArray(data.accounts) ? data.accounts.filter(Boolean) : []
  const bankAccounts = accounts.filter(acc => acc && acc.type !== 'Credit Card')

  const [showModal, setShowModal] = useState(false)
  const [editGoal, setEditGoal] = useState(null)
  const [form, setForm] = useState(EMPTY_GOAL_FORM)
  const [moveState, setMoveState] = useState(null)
  const [transferBusy, setTransferBusy] = useState(false)
  const [goalSaving, setGoalSaving] = useState(false)
  const goalLock = useRef(false)
  const goalAttempt = useRef(null)
  const transferLock = useRef(false)
  const transferAttempt = useRef(null)

  const handledActionTokenRef = useRef(null)
  const moveInputRefs = useRef({})

  function set(key, value) {
    setForm(current => ({ ...current, [key]: value }))
  }

  function getDefaultAccountId(goal) {
    const linked = bankAccounts.find(acc => acc._id === goal?.accountId)
    return (linked || bankAccounts[0])?._id || ''
  }

  function openAddModal() {
    playTick()
    setEditGoal(null)
    setForm(EMPTY_GOAL_FORM)
    setShowModal(true)
  }

  function openEditModal(goal) {
    playTick()
    setEditGoal(goal)
    setForm({
      name: goal.name || '',
      target: String(goal.target || ''),
      current: String(goal.current || 0),
      date: goal.date || '',
      accountId: goal.accountId || '',
    })
    setShowModal(true)
  }

  function closeModal() {
    setShowModal(false)
    setEditGoal(null)
    setForm(EMPTY_GOAL_FORM)
  }

  async function handleSaveGoal(e) {
    if (e) e.preventDefault()
    if (!form.name.trim() || !form.target) {
      notifyApp({ title: 'Goal needs details', message: 'Add a goal name and target amount before saving.', tone: 'warning' })
      return
    }
    const target = Number(form.target)
    const current = form.current === '' ? 0 : Number(form.current)
    const pocket = Number(editGoal?.pocketBalance) || 0
    if (!Number.isFinite(target) || target <= 0) {
      notifyApp({ title: 'Check target', message: 'Target amount must be greater than zero.', tone: 'warning' })
      return
    }
    if (!Number.isFinite(current) || current < 0) {
      notifyApp({ title: 'Check current saved', message: 'Current saved cannot be below zero.', tone: 'warning' })
      return
    }
    if (current < pocket) {
      notifyApp({
        title: 'Move money out first',
        message: 'Current saved cannot be lower than the money moved from an account. Transfer that money out first.',
        tone: 'warning',
      })
      return
    }

    const payload = {
      name: form.name.trim(),
      target,
      current,
      date: form.date,
      accountId: form.accountId || '',
      accountBalanceLinked: Boolean(form.accountId),
    }

    if (!tryBeginTransactionSubmit(goalLock)) return
    setGoalSaving(true)
    try {
      if (editGoal) {
        await fsUpdateSavingsGoal(user.uid, editGoal._id, payload, editGoal.current)
        notifyApp({ title: 'Goal updated', message: `${form.name} saved.`, tone: 'success' })
      } else {
        await fsCreateSavingsGoal(user.uid, payload, getComposerSubmitId(goalAttempt, [user.uid, 'goal-create'], payload, createOfflineTransactionId))
        goalAttempt.current = null
        notifyApp({ title: 'Goal created', message: `${form.name} added to your savings targets.`, tone: 'success' })
      }
      closeModal()
    } catch (error) {
      notifyApp({ title: 'Save failed', message: error.message || 'Could not save goal.', tone: 'error' })
    } finally { endTransactionSubmit(goalLock); setGoalSaving(false) }
  }

  async function handleGoalTransfer(goal, direction, rawAmount, accountIdOverride = null) {
    const value = parseFloat(rawAmount || 0)
    if (!Number.isFinite(value) || value <= 0) {
      notifyApp({ title: 'Check amount', message: 'Enter an amount greater than zero.', tone: 'warning' })
      return
    }
    if (transferBusy) return
    const accountId = accountIdOverride || moveState?.accountId || getDefaultAccountId(goal)
    if (!accountId) {
      notifyApp({ title: 'No account found', message: 'Add a cash, bank, or e-wallet account in Accounts first.', tone: 'warning' })
      return
    }

    if (!tryBeginTransactionSubmit(transferLock)) return
    setTransferBusy(true)
    try {
      const payload = {
        goalId: goal._id,
        accountId,
        amount: value,
        direction,
        date: today(),
      }
      await fsTransferGoal(user.uid, { ...payload, operationId: getComposerSubmitId(transferAttempt, [user.uid, "goal-transfer"], payload, createOfflineTransactionId) })
      transferAttempt.current = null
      setMoveState(null)
      notifyApp({
        title: direction === 'in' ? 'Money moved in 💰' : 'Money moved out',
        message: direction === 'in'
          ? `Moved ${fmt(value, s)} into ${goal.name}.`
          : `Moved ${fmt(value, s)} from ${goal.name} back to your account.`,
        tone: 'success',
      })
    } catch (error) {
      notifyApp({
        title: 'Transfer failed',
        message: error?.message || 'Could not move money. Try again.',
        tone: 'error',
      })
    } finally {
      endTransactionSubmit(transferLock)
      setTransferBusy(false)
    }
  }

  function toggleMove(goal, direction) {
    playTick()
    setMoveState(prev => {
      if (prev?.goalId === goal._id && prev.direction === direction) return null
      return {
        goalId: goal._id,
        direction,
        amount: '',
        accountId: prev?.goalId === goal._id && prev.accountId ? prev.accountId : getDefaultAccountId(goal),
      }
    })
  }

  function updateMoveState(patch) {
    setMoveState(prev => (prev ? { ...prev, ...patch } : prev))
  }

  const money = value => displayValue(privacyMode, fmt(value, s), maskMoney(s))
  const goals = (data.goals || []).map(goal => {
    const current = Number(goal.current) || 0
    const target = Number(goal.target) || 0
    const pocketBalance = Number(goal.pocketBalance) || 0
    const pct = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0
    const remaining = Math.max(0, target - current)
    return { ...goal, current, target, pocketBalance, pct, remaining }
  })

  const totalSaved = goals.reduce((sum, goal) => sum + goal.current, 0)
  const totalTarget = goals.reduce((sum, goal) => sum + goal.target, 0)
  const totalRemaining = Math.max(0, totalTarget - totalSaved)
  const overallPct = totalTarget > 0 ? Math.min(100, Math.round((totalSaved / totalTarget) * 100)) : 0
  const completedGoals = goals.filter(goal => goal.pct >= 100).length

  // Action deep-linking handler
  useEffect(() => {
    if (!actionRequest?.token || handledActionTokenRef.current === actionRequest.token) return undefined
    if (actionRequest.type !== 'goal-contribution' || !actionRequest.goalId) {
      handledActionTokenRef.current = actionRequest.token
      onActionHandled(actionRequest.token)
      return undefined
    }

    handledActionTokenRef.current = actionRequest.token
    const targetGoal = (data.goals || []).find(goal => goal._id === actionRequest.goalId)
    setMoveState({
      goalId: actionRequest.goalId,
      direction: 'in',
      amount: '',
      accountId: getDefaultAccountId(targetGoal),
    })
    const frameId = window.requestAnimationFrame(() => {
      const targetInput = moveInputRefs.current[actionRequest.goalId]
      if (targetInput) {
        safeScrollIntoView(targetInput, { behavior: 'smooth', block: 'center' })
        targetInput.focus()
      }
      onActionHandled(actionRequest.token)
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [actionRequest, onActionHandled])

  const renderGoalCard = (goal) => {
    const isComplete = goal.pct >= 100
    const linkedAcc = goal.accountId ? accounts.find(a => a._id === goal.accountId) : null
    const isMoveOpen = moveState?.goalId === goal._id
    const moveDirection = isMoveOpen ? moveState.direction : 'in'
    const hasPocket = goal.pocketBalance > 0

    return (
      <SwipeableCard
        key={goal._id}
        onSwipeRight={() => {
          if (!bankAccounts.length) {
            notifyApp({ title: 'No account found', message: 'Add a cash, bank, or e-wallet account in Accounts first.', tone: 'warning' })
            return
          }
          toggleMove(goal, 'in')
        }}
        rightLabel="Transfer in"
        rightIcon="💰"
        rightTone="success"
        onSwipeLeft={() => openEditModal(goal)}
        leftLabel="Edit"
        leftIcon="✎"
        leftTone="amber"
        onDoubleTap={() => openEditModal(goal)}
      >
        <div
          className={`${sStyles.goalCard} ${isComplete ? sStyles.goalCardComplete : ''}`}
          id={`goal-card-${goal._id}`}
        >
          <div className={sStyles.goalCardMain}>
            <div className={sStyles.goalLeading}>
              <div className={sStyles.goalIconWrap}>
                {isComplete ? '🎉' : '🎯'}
              </div>
              <div className={sStyles.goalInfo}>
                <div className={sStyles.goalNameRow}>
                  <span className={sStyles.goalName}>{goal.name}</span>
                  {linkedAcc && (
                    <span className={sStyles.linkedPill}>🔗 {linkedAcc.name}</span>
                  )}
                  {goal.date && (
                    <span className={sStyles.datePill}>Target {formatDisplayDate(goal.date)}</span>
                  )}
                </div>
                <div className={sStyles.goalMeta}>
                  <span>{money(goal.current)} saved</span>
                  <span className={sStyles.goalTargetMeta}>of {money(goal.target)}</span>
                </div>
              </div>
            </div>

            <div className={sStyles.goalTrailing}>
              <div className={`${sStyles.goalPctBadge} ${isComplete ? sStyles.pctComplete : ''}`}>
                {displayValue(privacyMode, `${goal.pct}%`, '•••')}
              </div>
              <span className={sStyles.goalRemainingText}>
                {isComplete ? 'Goal Met!' : `${money(goal.remaining)} left`}
              </span>
            </div>
          </div>

          {/* Progress Bar */}
          <div className={sStyles.goalProgressBar}>
            <div
              className={`${sStyles.goalProgressFill} ${isComplete ? sStyles.progressFillComplete : ''}`}
              style={{ width: `${goal.pct}%` }}
            />
          </div>

          {/* Quick Transfer In Preset Bar */}
          {!isComplete && (
            <div className={sStyles.depositPresetRow}>
              {DEPOSIT_PRESETS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  className={sStyles.btnPreset}
                  disabled={transferBusy || preset > goal.remaining}
                  title={preset > goal.remaining ? 'More than this goal still needs' : `Move ${fmt(preset, s)} in from your account`}
                  onClick={() => {
                    playTick()
                    handleGoalTransfer(goal, 'in', preset, getDefaultAccountId(goal))
                  }}
                >
                  +{fmt(preset, s)}
                </button>
              ))}
              <button
                type="button"
                className={`${sStyles.btnPreset} ${isMoveOpen && moveDirection === 'in' ? sStyles.btnPresetActive : ''}`}
                onClick={() => toggleMove(goal, 'in')}
              >
                Transfer in ✍️
              </button>
            </div>
          )}

          {/* Inline Transfer In / Out Panel */}
          {isMoveOpen && (
            <div className={sStyles.movePanel}>
              {!bankAccounts.length ? (
                <div className={sStyles.noAccountNote}>Add a cash, bank, or e-wallet account in Accounts first.</div>
              ) : (
                <>
                  <div className={sStyles.moveFieldRow}>
                    <label className={sStyles.fieldLabel} htmlFor={`goal-move-account-${goal._id}`}>
                      {moveDirection === 'in' ? 'From account' : 'To account'}
                    </label>
                    <select
                      id={`goal-move-account-${goal._id}`}
                      className={sStyles.moveSelect}
                      value={moveState.accountId}
                      onChange={e => updateMoveState({ accountId: e.target.value })}
                    >
                      {bankAccounts.map(acc => (
                        <option key={acc._id} value={acc._id}>
                          {acc.name} ({fmt(acc.balance, s)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className={sStyles.customDepositInputRow}>
                    <input
                      ref={node => { moveInputRefs.current[goal._id] = node }}
                      type="number"
                      min="0"
                      inputMode="decimal"
                      className={sStyles.depositInput}
                      placeholder={`Amount (${s})`}
                      value={moveState.amount}
                      onChange={e => updateMoveState({ amount: e.target.value })}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleGoalTransfer(goal, moveDirection)
                      }}
                      autoFocus
                    />
                    <button
                      type="button"
                      className={sStyles.btnDepositSubmit}
                      disabled={transferBusy}
                      onClick={() => { playTick(); handleGoalTransfer(goal, moveDirection) }}
                    >
                      {transferBusy ? 'Moving…' : moveDirection === 'in' ? 'Transfer in' : 'Transfer out'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Card Footer Micro-Actions */}
          <div className={sStyles.cardFooterRow}>
            <div className={sStyles.microActions}>
              <button
                type="button"
                className={sStyles.btnMini}
                onClick={() => openEditModal(goal)}
                title="Edit goal"
              >
                ✎ Edit
              </button>
              {hasPocket && (
                <button
                  type="button"
                  className={`${sStyles.btnMini} ${isMoveOpen && moveDirection === 'out' ? sStyles.btnPresetActive : ''}`}
                  onClick={() => toggleMove(goal, 'out')}
                  title="Move money back to an account"
                >
                  ↩ Transfer out
                </button>
              )}
              <button
                type="button"
                className={`${sStyles.btnMini} ${sStyles.btnMiniDanger}`}
                onClick={async () => {
                  playTick()
                  if (hasPocket) {
                    notifyApp({
                      title: 'Move money out first',
                      message: 'This goal holds money from an account. Transfer it out before you delete the goal.',
                      tone: 'warning',
                    })
                    return
                  }
                  if (!(await confirmDeleteApp(goal.name))) return
                  try {
                    const originalGoal = (data.goals || []).find(item => item._id === goal._id)
                    await fsDel(user.uid, 'goals', goal._id)
                    notifyApp({
                      title: `"${goal.name}" deleted`,
                      tone: 'neutral',
                      action: {
                        label: 'Undo',
                        onClick: async () => {
                          if (!originalGoal) return
                          const { _id, createdAt, ...rest } = originalGoal
                          await fsAdd(user.uid, 'goals', rest)
                        },
                      },
                    })
                  } catch {
                    notifyApp({ title: 'Delete failed', message: 'Could not delete this goal. Try again.', tone: 'error' })
                  }
                }}
                title="Delete goal"
              >
                🗑
              </button>
            </div>

            <span className={sStyles.cardSubStatus}>
              {isComplete ? '🎉 Target Achieved' : goal.date ? `Pace: ${formatDisplayDate(goal.date)}` : 'Self-paced'}
            </span>
          </div>
        </div>
      </SwipeableCard>
    )
  }

  const mainContent = (
    <div className={sStyles.wrap}>
      {/* 1. COMMAND BAR (When in tab hub) */}
      <div className={sStyles.commandBar}>
        <div className={sStyles.commandMetrics}>
          <div className={sStyles.commandMetricGroup}>
            <span className={sStyles.commandLabel}>Total Goals Funded</span>
            <div className={sStyles.commandValueRow}>
              <span className={sStyles.commandValue}>{money(totalSaved)}</span>
              <span className={sStyles.commandTargetSub}>of {money(totalTarget)} target</span>
              <span className={sStyles.overallPctBadge}>{overallPct}% Funded</span>
            </div>
          </div>

          <button
            type="button"
            className={sStyles.btnPrimary}
            onClick={openAddModal}
          >
            + Add Goal
          </button>
        </div>

        {/* Global Progress Track */}
        {goals.length > 0 && (
          <div className={sStyles.commandProgressTrack}>
            <div className={sStyles.trackBar}>
              <div
                className={sStyles.trackFill}
                style={{ width: `${overallPct}%` }}
              />
            </div>
            <div className={sStyles.trackMetaRow}>
              <span>{completedGoals} of {goals.length} goals completed</span>
              <span>{money(totalRemaining)} remaining gap</span>
            </div>
          </div>
        )}
      </div>

      {/* 2. GOALS GRID */}
      {!goals.length ? (
        <div className={sStyles.emptyCard}>
          <div className={sStyles.emptyIcon}>🎯</div>
          <div className={sStyles.emptyTitle}>No savings goals yet</div>
          <div className={sStyles.emptyBody}>
            Create concrete targets like Emergency Fund, Travel, Gadgets, or Tuition to track your financial growth.
          </div>
          <button type="button" className={sStyles.btnPrimary} onClick={openAddModal} style={{ marginTop: 8 }}>
            + Create First Goal
          </button>
        </div>
      ) : (
        <div className={sStyles.goalsGrid}>
          {goals.map(renderGoalCard)}
        </div>
      )}

      {/* 3. PORTALED ADD / EDIT GOAL MODAL */}
      <ModalShell
        isOpen={showModal}
        onClose={closeModal}
        title={editGoal ? `Update ${editGoal.name}` : 'Set a New Goal'}
        overlayClassName={sStyles.modalOverlay}
        className={sStyles.modalCard}
      >
        {({ titleId }) => (<>
          <div className={sStyles.modalHeader}>
            <div>
              <div className={sStyles.modalEyebrow}>{editGoal ? 'Editing Goal' : 'New Savings Target'}</div>
              <div id={titleId} className={sStyles.modalTitle}>{editGoal ? `Update ${editGoal.name}` : 'Set a New Goal'}</div>
            </div>
            <button type="button" className={sStyles.modalClose} onClick={closeModal}>✕</button>
          </div>

            <form onSubmit={handleSaveGoal} className={sStyles.modalBody}>
              <div className={sStyles.field}>
                <label className={sStyles.fieldLabel} htmlFor="goal-name">Goal Name</label>
                <input
                  id="goal-name"
                  className={sStyles.fieldInput}
                  placeholder="e.g. Emergency Fund, New Laptop, Japan Trip"
                  value={form.name}
                  onChange={e => set('name', e.target.value)}
                  autoFocus
                />
              </div>

              <div className={sStyles.formRowTwoCol}>
                <div className={sStyles.field}>
                  <label className={sStyles.fieldLabel} htmlFor="goal-target">Target Amount ({s})</label>
                  <input
                    id="goal-target"
                    type="number"
                    min="0"
                    step="any"
                    className={sStyles.fieldInputBig}
                    placeholder="0.00"
                    value={form.target}
                    onChange={e => set('target', e.target.value)}
                  />
                </div>

                <div className={sStyles.field}>
                  <label className={sStyles.fieldLabel} htmlFor="goal-current">Current Saved ({s})</label>
                  <input
                    id="goal-current"
                    type="number"
                    min="0"
                    step="any"
                    className={sStyles.fieldInputBig}
                    placeholder="0.00"
                    value={form.current}
                    onChange={e => set('current', e.target.value)}
                  />
                </div>
              </div>

              {(Number(editGoal?.pocketBalance) || 0) > 0 && (
                <div className={sStyles.pocketNote}>
                  Includes {money(Number(editGoal.pocketBalance) || 0)} moved from an account. Transfer that money out before you lower this amount.
                </div>
              )}

              <div className={sStyles.formRowTwoCol}>
                <div className={sStyles.field}>
                  <label className={sStyles.fieldLabel} htmlFor="goal-date">Target Date (Optional)</label>
                  <input
                    id="goal-date"
                    type="date"
                    className={sStyles.fieldInput}
                    value={form.date}
                    onChange={e => set('date', e.target.value)}
                  />
                </div>

                <div className={sStyles.field}>
                  <label className={sStyles.fieldLabel} htmlFor="goal-account">Default Account (Optional)</label>
                  <select
                    id="goal-account"
                    className={sStyles.fieldInput}
                    value={form.accountId}
                    onChange={e => set('accountId', e.target.value)}
                  >
                    <option value="">No default (choose on each transfer)</option>
                    {bankAccounts.map(acc => (
                      <option key={acc._id} value={acc._id}>
                        {acc.name} ({fmt(acc.balance, s)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className={sStyles.modalActions}>
                <button type="button" className={sStyles.btnSecondary} onClick={closeModal}>
                  Cancel
                </button>
                <button type="submit" className={sStyles.btnPrimary} disabled={goalSaving}>
                  {goalSaving ? 'Saving…' : editGoal ? 'Save Changes' : 'Create Goal'}
                </button>
              </div>
          </form>
        </>)}
      </ModalShell>
    </div>
  )

  return hideHeader ? mainContent : <div className={styles.page}>{mainContent}</div>
}
