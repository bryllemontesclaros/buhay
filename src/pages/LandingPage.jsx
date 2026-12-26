import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { Link, useNavigate } from 'react-router-dom'
import RouteMeta from '../components/RouteMeta'
import BrandLogo from '../components/BrandLogo'
import { auth } from '../lib/firebase'
import styles from './LandingPage.module.css'

const days = [
  { day: '15', name: 'Income', amount: '+₱34,279', tone: 'income' },
  { day: '19', name: 'Expense', amount: '−₱26,821', tone: 'expense' },
]

const calendarDays = [
  { day: '14', balance: '₱0' },
  { day: '15', balance: '₱34.3k', tone: 'income' },
  { day: '16', balance: '₱34.3k' },
  { day: '17', balance: '₱34.3k' },
  { day: '18', balance: '₱34.3k' },
  { day: '19', balance: '₱7.5k', tone: 'expense', selected: true },
  { day: '20', balance: '₱7.5k' },
]

export default function LandingPage() {
  const navigate = useNavigate()
  const [isSignedIn, setIsSignedIn] = useState(false)

  useEffect(() => onAuthStateChanged(auth, user => setIsSignedIn(Boolean(user))), [])

  function handleStart() {
    navigate(isSignedIn ? '/app' : '/signup')
  }

  return (
    <div className={styles.page}>
      <RouteMeta
        title="Buhay — See your money ahead"
        description="A clear view of your accounts, scheduled expenses, and projected cash balance."
      />
      <header className={styles.header}>
        <BrandLogo to="/" />
        <nav className={styles.headerActions} aria-label="Account">
          <button type="button" className={styles.signIn} onClick={() => navigate('/login')}>Sign in</button>
          <button type="button" className={styles.startButton} onClick={handleStart}>{isSignedIn ? 'Open Buhay' : 'Get started'}</button>
        </nav>
      </header>

      <main>
        <section className={styles.hero}>
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>A clear daily money ledger</p>
            <h1>See today’s balance. Know what’s coming next.</h1>
            <div className={styles.heroActions}>
              <button type="button" className={styles.startButton} onClick={handleStart}>{isSignedIn ? 'Open your calendar' : 'Get started'}</button>
              <span className={styles.reassurance}>Your accounts, upcoming commitments, and recent activity in one calm view.</span>
            </div>
          </div>

          <div className={styles.preview} aria-label="Illustrative Buhay calendar with sample balances and transactions">
            <div className={styles.previewTop}>
              <div className={styles.previewTitle}><strong>Cash calendar</strong><span>December 2026</span></div>
              <span className={styles.sampleTag}>Sample data</span>
            </div>
            <div className={styles.previewContent}>
              <div className={styles.calendarPreview}>
                <div className={styles.balanceRow}>
                  <div><span className={styles.previewLabel}>Projected cash</span><strong className={styles.balance}>₱7,458</strong></div>
                  <span className={styles.projectionTag}><span /> Dec 19 close · ₱0 opening</span>
                </div>
                <div className={styles.weekdays} aria-hidden="true"><span>MON</span><span>TUE</span><span>WED</span><span>THU</span><span>FRI</span><span>SAT</span><span>SUN</span></div>
                <div className={styles.calendarDays} aria-hidden="true">
                  {calendarDays.map(item => (
                    <div className={`${styles.calendarDay} ${item.selected ? styles.calendarDaySelected : ''}`} key={item.day}>
                      <span>{item.day}</span>
                      <small>{item.balance}</small>
                      {item.tone && <i className={item.tone === 'income' ? styles.dayIncome : styles.dayExpense} />}
                    </div>
                  ))}
                </div>
              </div>
              <div className={styles.previewSchedule}>
                <div className={styles.scheduleHeading}><strong>Scheduled entries</strong><span>2 entries</span></div>
                {days.map(item => <div className={styles.eventRow} key={item.day}>
                  <span className={styles.date}>{item.day}</span>
                  <span className={styles.eventName}>{item.name}</span>
                  <span className={item.tone === 'income' ? styles.income : styles.expense}>{item.amount}</span>
                </div>)}
              </div>
            </div>
          </div>
        </section>

        <section className={styles.capabilities} aria-label="What Buhay helps you track">
          <div><span className={styles.capabilityIndex}>01</span><h2>Know your balance</h2><p>Keep cash, bank, and e-wallet balances together in one view.</p></div>
          <div><span className={styles.capabilityIndex}>02</span><h2>See what’s ahead</h2><p>Scheduled income and expenses show how your balance may change.</p></div>
          <div><span className={styles.capabilityIndex}>03</span><h2>Review activity</h2><p>See what changed and when, with a clear record of transactions.</p></div>
        </section>

        <section className={styles.trust} aria-label="Buhay privacy and control">
          <div><span className={styles.eyebrow}>Built for personal records</span><h2>Your money stays understandable.</h2></div>
          <div className={styles.trustList}>
            <p><strong>No bank passwords</strong><span>You enter the balances and records you want to track.</span></p>
            <p><strong>You stay in control</strong><span>Export your data or remove it from your account whenever you choose.</span></p>
            <p><strong>Private by design</strong><span>Your finance records are separated under your account.</span></p>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <span>© {new Date().getFullYear()} Buhay</span>
        <div><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/login">Sign in</Link></div>
      </footer>
    </div>
  )
}
