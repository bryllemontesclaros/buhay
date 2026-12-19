import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { Link, useNavigate } from 'react-router-dom'
import RouteMeta from '../components/RouteMeta'
import BrandLogo from '../components/BrandLogo'
import { auth } from '../lib/firebase'
import styles from './LandingPage.module.css'

const days = [
  { day: '17', name: 'Water bill', amount: '-₱500', tone: 'expense' },
  { day: '18', name: 'Rent', amount: '-₱5,000', tone: 'expense' },
  { day: '19', name: 'Salary', amount: '+₱15,000', tone: 'income' },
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
            <p className={styles.eyebrow}>Your money, in view</p>
            <h1>Buhay</h1>
            <p className={styles.lede}>See what you have today and what your money is set to do next.</p>
            <div className={styles.heroActions}>
              <button type="button" className={styles.startButton} onClick={handleStart}>{isSignedIn ? 'Go to your calendar' : 'Start managing money'}</button>
              <span className={styles.reassurance}>Simple daily finance tracking</span>
            </div>
          </div>

          <div className={styles.preview} aria-label="Buhay calendar preview">
            <div className={styles.previewTop}>
              <div><span className={styles.previewLabel}>MONTHLY VIEW</span><strong>Cash calendar</strong></div>
              <span className={styles.month}>December 2026</span>
            </div>
            <div className={styles.balanceRow}>
              <div><span className={styles.previewLabel}>PROJECTED BALANCE</span><strong className={styles.balance}>₱373,000</strong></div>
              <span className={styles.projectionTag}><span /> Forecast</span>
            </div>
            <div className={styles.weekdays} aria-hidden="true"><span>MON</span><span>TUE</span><span>WED</span><span>THU</span><span>FRI</span><span>SAT</span><span>SUN</span></div>
            <div className={styles.calendarRows}>
              {days.map(item => <div className={styles.eventRow} key={item.day}>
                <span className={styles.date}>{item.day}</span>
                <span className={styles.eventName}>{item.name}</span>
                <span className={item.tone === 'income' ? styles.income : styles.expense}>{item.amount}</span>
              </div>)}
            </div>
            <div className={styles.previewFooter}><span>Accounts</span><span>Recurring</span><span>History</span><b>Calendar</b></div>
          </div>
        </section>

        <section className={styles.capabilities} aria-label="What Buhay helps you track">
          <div><span className={styles.capabilityIndex}>01</span><h2>Accounts</h2><p>Keep bank, cash, and e-wallet balances together.</p></div>
          <div><span className={styles.capabilityIndex}>02</span><h2>Upcoming money</h2><p>Schedule recurring income and expenses to see their effect ahead of time.</p></div>
          <div><span className={styles.capabilityIndex}>03</span><h2>Daily history</h2><p>Review what changed and when, with a clear record of each transaction.</p></div>
        </section>
      </main>

      <footer className={styles.footer}>
        <span>© {new Date().getFullYear()} Buhay</span>
        <div><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/login">Sign in</Link></div>
      </footer>
    </div>
  )
}
