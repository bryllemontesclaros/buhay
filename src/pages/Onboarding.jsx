import { useMemo, useRef, useState } from 'react'
import { fsCompleteOnboarding } from '../lib/firestore'
import { createAccountFeedback } from '../lib/appFeedback'
import { CURRENCIES, fmt, today } from '../lib/utils'
import { buildOnboardingBaseline } from '../lib/onboardingBaseline'
import styles from './Onboarding.module.css'
import BrandLogo from '../components/BrandLogo'

const STEPS = ['currency', 'accounts', 'bills', 'review']
const STEP_DETAILS = {
  currency: { label: 'Currency', desc: 'Choose your default currency' },
  accounts: { label: 'Accounts', desc: 'Starting balances across cash & banks' },
  bills: { label: 'Bills & Income', desc: 'Recurring income and monthly commitments' },
  review: { label: 'Cockpit Review', desc: 'Verify your baseline & launch' },
}

const ACCOUNT_PRESETS = [
  { name: 'Physical Cash', type: 'Cash', color: '#22d87a' },
  { name: 'GCash / Maya', type: 'E-wallet', color: '#007dfc' },
  { name: 'Primary Bank (BDO/BPI)', type: 'Bank', color: '#6eb5ff' },
  { name: 'High-Yield Savings', type: 'Bank', color: '#b48eff' },
  { name: 'Crypto Holdings', type: 'Investment', color: '#ffb347' },
  { name: 'Credit Card', type: 'Credit Card', color: '#ff5370' },
]

const BILL_PRESETS = [
  { desc: 'Monthly Salary', type: 'income', cat: 'Salary', amount: 35000, due: 15, recur: 'monthly' },
  { desc: 'Rent / Housing', type: 'expense', cat: 'Housing', amount: 12000, due: 1, recur: 'monthly' },
  { desc: 'Electricity (Meralco)', type: 'expense', cat: 'Utilities', amount: 3500, due: 18, recur: 'monthly' },
  { desc: 'Internet / Wi-Fi', type: 'expense', cat: 'Utilities', amount: 1899, due: 20, recur: 'monthly' },
  { desc: 'Water Utility', type: 'expense', cat: 'Utilities', amount: 450, due: 22, recur: 'monthly' },
  { desc: 'Netflix & Spotify', type: 'expense', cat: 'Subscriptions', amount: 798, due: 10, recur: 'monthly' },
]

function createDefaultAccount(id, name, type, color, balance = '') {
  return { id, name, type, color, balance }
}

export default function Onboarding({ user, onComplete }) {
  const { notifyApp } = createAccountFeedback(user?.uid)
  const [step, setStep] = useState(0)
  const [currency, setCurrency] = useState('PHP')
  const [accounts, setAccounts] = useState([])
  const [bills, setBills] = useState([])
  const [saving, setSaving] = useState(false)
  const [attemptedAccounts, setAttemptedAccounts] = useState(false)
  const [attemptedBills, setAttemptedBills] = useState(false)
  const nextRowId = useRef(0)
  const saveInFlightRef = useRef(false)

  const curr = CURRENCIES.find(c => c.code === currency) || CURRENCIES[0]
  const symbol = curr.symbol

  const todayKey = today()
  const baseline = useMemo(() => buildOnboardingBaseline(accounts, bills, todayKey), [accounts, bills, todayKey])
  const { startingLiquidity, openingNetWorth, liquidAccountCount, monthlyExpenses, monthlyIncome } = baseline

  const currentStepKey = STEPS[step]

  function addAccount(preset) {
    const newId = `acc-${Date.now()}-${nextRowId.current++}`
    setAccounts(currAccs => [
      ...currAccs,
      createDefaultAccount(newId, preset.name, preset.type, preset.color, ''),
    ])
  }

  function removeAccount(id) {
    setAccounts(currAccs => currAccs.filter(acc => acc.id !== id))
  }

  function updateAccount(id, field, value) {
    setAccounts(currAccs =>
      currAccs.map(acc => (acc.id === id ? { ...acc, [field]: value } : acc))
    )
  }

  function addBill(preset) {
    const newId = `bill-${Date.now()}-${nextRowId.current++}`
    setBills(currBills => [
      ...currBills,
      {
        id: newId,
        desc: preset.desc,
        amount: String(preset.amount || ''),
        due: String(preset.due || '1'),
        recur: preset.recur || 'monthly',
        type: preset.type || 'expense',
        cat: preset.cat || 'General',
      },
    ])
  }

  function removeBill(id) {
    setBills(currBills => currBills.filter(b => b.id !== id))
  }

  function updateBill(id, field, value) {
    setBills(currBills =>
      currBills.map(b => (b.id === id ? { ...b, [field]: value } : b))
    )
  }

  function validateAccountStep() {
    setAttemptedAccounts(true)
    if (Object.keys(baseline.accountErrors).length) {
      notifyApp('Check your account names and starting balances.', { type: 'error' })
      return false
    }
    return true
  }

  function validateBillStep() {
    setAttemptedBills(true)
    if (Object.keys(baseline.billErrors).length) {
      notifyApp('Check your bill and income descriptions, amounts, and pay/due days.', { type: 'error' })
      return false
    }
    return true
  }

  async function handleFinish() {
    if (saveInFlightRef.current) return
    const validated = buildOnboardingBaseline(accounts, bills, today())
    if (!validateAccountStep()) { setStep(1); return }
    if (!validateBillStep()) { setStep(2); return }
    saveInFlightRef.current = true
    setSaving(true)

    try {
      const payload = {
        profile: {
          currency,
          displayName: user?.displayName || '',
          email: user?.email || '',
          onboardedAt: Date.now(),
        },
        accounts: validated.accounts,
        bills: validated.bills,
        income: validated.income,
      }

      await fsCompleteOnboarding(user.uid, payload)
    } catch (err) {
      saveInFlightRef.current = false
      notifyApp('Failed to initialize setup. Please try again.', { type: 'error' })
      setSaving(false)
      return
    }
    // Keep the guard locked after the seed succeeds until onboarding unmounts.
    notifyApp('Your money view is ready.', { type: 'success' })
    if (onComplete) onComplete()
  }

  return (
    <div className={styles.screen}>
      <div className={styles.shell}>
        <aside className={styles.sideRail}>
          <div className={styles.brandBlock}>
            <BrandLogo to="/" />
            <div className={styles.kicker} style={{ marginTop: '12px' }}>Bawat araw, mas malinaw.</div>
            <h2 className={styles.sideTitle}>Set your baseline in under 60 seconds.</h2>
            <p className={styles.sideSub}>
              Zero bank passwords required. You control every balance, bill, and forecast projection.
            </p>
          </div>

          <div className={styles.progressCard}>
            <div className={styles.progressHeader}>Setup Steps</div>
            <div className={styles.stepList}>
              {STEPS.map((sKey, idx) => {
                const sDetail = STEP_DETAILS[sKey]
                const isCurrent = idx === step
                const isDone = idx < step
                return (
                  <div
                    key={sKey}
                    className={`${styles.stepItem} ${isCurrent ? styles.stepItemActive : ''} ${isDone ? styles.stepItemDone : ''}`}
                  >
                    <div className={styles.stepBadge}>{isDone ? '✓' : idx + 1}</div>
                    <div className={styles.stepInfo}>
                      <div className={styles.stepLabel}>{sDetail.label}</div>
                      <div className={styles.stepDesc}>{sDetail.desc}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </aside>

        <main className={styles.card}>
          {currentStepKey === 'currency' && (
            <div className={styles.stepWrap}>
              <div className={styles.kicker}>Step 1 of 4</div>
              <h1 className={styles.stepTitle}>Choose your default currency</h1>
              <p className={styles.stepSub}>This sets the symbol and format for your cashflow calendar, balances, and reports.</p>

              <div className={styles.currencyGrid}>
                {CURRENCIES.map(c => {
                  const isSelected = c.code === currency
                  return (
                    <button
                      key={c.code}
                      type="button"
                      className={`${styles.currencyBtn} ${isSelected ? styles.currencyBtnActive : ''}`}
                      onClick={() => setCurrency(c.code)}
                      aria-pressed={isSelected}
                    >
                      <span className={styles.currencySymbol}>{c.symbol}</span>
                      <strong className={styles.currencyCode}>{c.code}</strong>
                      <span className={styles.currencyName}>{c.name}</span>
                    </button>
                  )
                })}
              </div>

              <div className={styles.actionBar}>
                <div />
                <button type="button" className={styles.btnNext} onClick={() => setStep(1)}>
                  Next: Starting Accounts →
                </button>
              </div>
            </div>
          )}

          {currentStepKey === 'accounts' && (
            <div className={styles.stepWrap}>
              <div className={styles.kicker}>Step 2 of 4</div>
              <h1 className={styles.stepTitle}>Add your starting accounts</h1>
              <p className={styles.stepSub}>Enter opening balances, including 0 or negative balances. For credit cards, enter the positive amount you owe. Remove any accounts you do not want to track.</p>

              <div className={styles.presetChipWrap}>
                <span className={styles.presetLabel}>Quick Add:</span>
                {ACCOUNT_PRESETS.map(preset => (
                  <button
                    key={preset.name}
                    type="button"
                    className={styles.presetChip}
                    onClick={() => addAccount(preset)}
                  >
                    <span>{preset.name}</span>
                  </button>
                ))}
              </div>

              <div className={styles.accountStack}>
                {accounts.map(acc => (
                  <div key={acc.id} className={styles.accountRowCard}>
                    <div className={styles.accountRowMain}>
                      <input
                        id={`account-name-${acc.id}`}
                        type="text"
                        className={styles.inputName}
                        placeholder="Account name"
                        value={acc.name}
                        onChange={e => updateAccount(acc.id, 'name', e.target.value)}
                        aria-label="Account name"
                        aria-invalid={Boolean(attemptedAccounts && baseline.accountErrors[acc.id]?.name)}
                        aria-describedby={attemptedAccounts && baseline.accountErrors[acc.id] ? `account-error-${acc.id}` : undefined}
                      />
                      <div className={styles.balanceInputWrap}>
                        <span className={styles.currencyPrefix}>{symbol}</span>
                        <input
                          id={`account-balance-${acc.id}`}
                          type="number"
                          className={styles.inputBalance}
                          placeholder={acc.type === 'Credit Card' ? 'Amount owed' : '0.00'}
                          min={acc.type === 'Credit Card' ? '0' : undefined}
                          step="any"
                          inputMode="decimal"
                          value={acc.balance}
                          onChange={e => updateAccount(acc.id, 'balance', e.target.value)}
                          aria-label={`${acc.name || 'Account'} ${acc.type === 'Credit Card' ? 'amount owed' : 'starting balance'}`}
                          aria-invalid={Boolean(attemptedAccounts && baseline.accountErrors[acc.id]?.balance)}
                          aria-describedby={attemptedAccounts && baseline.accountErrors[acc.id] ? `account-error-${acc.id}` : undefined}
                        />
                      </div>
                      {attemptedAccounts && baseline.accountErrors[acc.id] && (
                        <p id={`account-error-${acc.id}`} role="alert" style={{ flexBasis: '100%', color: 'var(--expense)', fontSize: 12 }}>
                          {Object.values(baseline.accountErrors[acc.id]).join(' ')}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      className={styles.removeRowBtn}
                      onClick={() => removeAccount(acc.id)}
                      title="Remove account"
                      aria-label={`Remove ${acc.name || 'account'}`}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>

              <div className={styles.insightCard}>
                <div className={styles.insightLabel}>Starting Liquidity</div>
                <div className={styles.insightValue}>{fmt(startingLiquidity, symbol)}</div>
                <div className={styles.insightSub}>Across {liquidAccountCount} cash, bank or e-wallet account{liquidAccountCount === 1 ? '' : 's'}. Opening net worth: {fmt(openingNetWorth, symbol)}. Only valid entries are included.</div>
              </div>

              <div className={styles.actionBar}>
                <button type="button" className={styles.btnSkip} onClick={() => setStep(0)}>← Back</button>
                <button type="button" className={styles.btnNext} onClick={() => { if (validateAccountStep()) setStep(2) }}>
                  Next: Recurring Bills →
                </button>
              </div>
            </div>
          )}

          {currentStepKey === 'bills' && (
            <div className={styles.stepWrap}>
              <div className={styles.kicker}>Step 3 of 4</div>
              <h1 className={styles.stepTitle}>Add recurring bills & commitments</h1>
              <p className={styles.stepSub}>Add the monthly income and bills you want included in your forecast. You can add other payment schedules after setup.</p>

              <div className={styles.presetChipWrap}>
                <span className={styles.presetLabel}>Quick Add:</span>
                {BILL_PRESETS.map(preset => (
                  <button
                    key={preset.desc}
                    type="button"
                    className={styles.presetChip}
                    onClick={() => addBill(preset)}
                  >
                    <span>{preset.desc}</span>
                    <span className={styles.presetAmount}>{symbol}{preset.amount.toLocaleString()}</span>
                  </button>
                ))}
              </div>

              <div className={styles.accountStack}>
                {bills.map(bill => (
                  <div key={bill.id} className={styles.accountRowCard}>
                    <div className={styles.accountRowMain}>
                      <input
                        id={`bill-desc-${bill.id}`}
                        type="text"
                        className={styles.inputName}
                        placeholder="Bill description (e.g. Meralco)"
                        value={bill.desc}
                        onChange={e => updateBill(bill.id, 'desc', e.target.value)}
                        aria-label="Bill description"
                        aria-invalid={Boolean(attemptedBills && baseline.billErrors[bill.id]?.desc)}
                        aria-describedby={attemptedBills && baseline.billErrors[bill.id] ? `bill-error-${bill.id}` : undefined}
                      />
                      <div className={styles.billDueWrap}>
                        <label htmlFor={`bill-due-${bill.id}`}>{bill.type === 'income' ? 'Pay Day:' : 'Due Day:'}</label>
                        <input
                          id={`bill-due-${bill.id}`}
                          type="number"
                          min="1"
                          max="31"
                          step="1"
                          className={styles.inputDue}
                          value={bill.due}
                          onChange={e => updateBill(bill.id, 'due', e.target.value)}
                          aria-label={`${bill.desc || (bill.type === 'income' ? 'Income' : 'Bill')} ${bill.type === 'income' ? 'pay' : 'due'} day of month`}
                          aria-invalid={Boolean(attemptedBills && baseline.billErrors[bill.id]?.due)}
                          aria-describedby={attemptedBills && baseline.billErrors[bill.id] ? `bill-error-${bill.id}` : undefined}
                        />
                      </div>
                      <div className={styles.balanceInputWrap}>
                        <span className={styles.currencyPrefix}>{symbol}</span>
                        <input
                          id={`bill-amount-${bill.id}`}
                          type="number"
                          className={styles.inputBalance}
                          placeholder="0.00"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          value={bill.amount}
                          onChange={e => updateBill(bill.id, 'amount', e.target.value)}
                          aria-label={`${bill.desc || 'Bill'} amount`}
                          aria-invalid={Boolean(attemptedBills && baseline.billErrors[bill.id]?.amount)}
                          aria-describedby={attemptedBills && baseline.billErrors[bill.id] ? `bill-error-${bill.id}` : undefined}
                        />
                      </div>
                      {attemptedBills && baseline.billErrors[bill.id] && (
                        <p id={`bill-error-${bill.id}`} role="alert" style={{ flexBasis: '100%', color: 'var(--expense)', fontSize: 12 }}>
                          {Object.values(baseline.billErrors[bill.id]).join(' ')}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      className={styles.removeRowBtn}
                      onClick={() => removeBill(bill.id)}
                      title="Remove bill"
                      aria-label={`Remove ${bill.desc || 'bill'}`}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>

              <div className={styles.insightCard}>
                <div className={styles.insightLabel}>Estimated Monthly Fixed Outflows</div>
                <div className={styles.insightValue}>{fmt(monthlyExpenses, symbol)} / mo</div>
                <div className={styles.insightSub}>Monthly recurring income: {fmt(monthlyIncome, symbol)}. Only valid entries are included.</div>
              </div>

              <div className={styles.actionBar}>
                <button type="button" className={styles.btnSkip} onClick={() => setStep(1)}>← Back</button>
                <button type="button" className={styles.btnNext} onClick={() => { if (validateBillStep()) setStep(3) }}>
                  Review Cockpit →
                </button>
              </div>
            </div>
          )}

          {currentStepKey === 'review' && (
            <div className={styles.stepWrap}>
              <div className={styles.kicker}>Step 4 of 4</div>
              <h1 className={styles.stepTitle}>Your Financial Baseline is Ready</h1>
              <p className={styles.stepSub}>Review your starting numbers. You can freely edit, add, or adjust any of these anytime inside the app.</p>

              <div className={styles.reviewGrid}>
                <div className={styles.reviewCard}>
                  <div className={styles.reviewLabel}>Default Currency</div>
                  <div className={styles.reviewValue}>{curr.code} ({curr.symbol})</div>
                  <div className={styles.reviewSub}>All reports formatted in {curr.label}</div>
                </div>

                <div className={styles.reviewCard}>
                  <div className={styles.reviewLabel}>Starting Liquidity</div>
                  <div className={styles.reviewValue}>{fmt(startingLiquidity, symbol)}</div>
                  <div className={styles.reviewSub}>Across {liquidAccountCount} liquid account{liquidAccountCount === 1 ? '' : 's'}. Opening net worth: {fmt(openingNetWorth, symbol)}.</div>
                </div>

                <div className={styles.reviewCard}>
                  <div className={styles.reviewLabel}>Monthly Fixed Commitments</div>
                  <div className={styles.reviewValue}>{fmt(monthlyExpenses, symbol)} / mo</div>
                  <div className={styles.reviewSub}>{baseline.bills.length} recurring expense{baseline.bills.length === 1 ? '' : 's'} mapped. Monthly income: {fmt(monthlyIncome, symbol)} ({baseline.income.length} scheduled).</div>
                </div>

                <div className={styles.reviewCard}>
                  <div className={styles.reviewLabel}>Initial Runway Buffer</div>
                  <div className={styles.reviewValue}>
                    {monthlyExpenses > 0 ? `${(startingLiquidity / monthlyExpenses).toFixed(1)} Months` : 'Add expenses'}
                  </div>
                  <div className={styles.reviewSub}>Based on starting liquid balance vs fixed burn</div>
                </div>
              </div>

              <div className={styles.finalLaunchBox}>
                <div className={styles.finalLaunchTitle}>Ready to take full control?</div>
                <p className={styles.finalLaunchText}>
                  Your 30-day cashflow calendar, envelope budget runway, and liquidity dashboard are ready to launch.
                </p>
                <button
                  type="button"
                  className={styles.btnFinish}
                  onClick={handleFinish}
                  disabled={saving}
                >
                  {saving ? 'Setting up your calendar...' : 'Open my calendar →'}
                </button>
              </div>

              <div className={styles.actionBar}>
                <button type="button" className={styles.btnSkip} onClick={() => setStep(2)} disabled={saving}>← Back</button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
