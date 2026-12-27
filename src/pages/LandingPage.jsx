import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { Link, useNavigate } from 'react-router-dom'
import RouteMeta from '../components/RouteMeta'
import BrandLogo from '../components/BrandLogo'
import { auth } from '../lib/firebaseAuth'
import styles from './LandingPage.module.css'

const days = [
  { day: '15', name: 'Payday', amount: '+₱34,279', tone: 'income' },
  { day: '19', name: 'Bills', amount: '−₱26,821', tone: 'expense' },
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
        title="Buhay — Cashflow & Bills Tracker"
        description="Track cash, bank accounts and e-wallets. Record income, plan bills and estimate daily balances with Buhay’s cashflow calendar."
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
            <p className={styles.eyebrow}>A calendar-first money notebook</p>
            <h1>See what’s left after payday and bills.</h1>
            <p className={styles.heroDescription}>Track cash, bank accounts and e-wallets in one place. Record income and bills, then estimate daily balances with your cashflow calendar.</p>
            <div className={styles.heroActions}>
              <button type="button" className={styles.startButton} onClick={handleStart}>{isSignedIn ? 'Open your calendar' : 'Get started'}</button>
              <span className={styles.reassurance}>Manual tracking. No bank connection needed.</span>
            </div>
          </div>

          <figure className={styles.preview} aria-label="Illustrative Buhay calendar with sample balances and transactions">
            <div className={styles.previewTop}>
              <div className={styles.previewTitle}><strong>Cash calendar</strong><span>December 2026</span></div>
              <span className={styles.sampleTag}>Sample data</span>
            </div>
            <div className={styles.previewContent}>
              <div className={styles.calendarPreview}>
                <div className={styles.balanceRow}>
                  <div><span className={styles.previewLabel}>Estimated closing cash</span><strong className={styles.balance}>₱7,458</strong></div>
                  <span className={styles.projectionTag}><span /> Dec 19 · ₱0 opening</span>
                </div>
                <div className={styles.weekdays} aria-hidden="true"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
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
            <figcaption className={styles.previewCaption}>Illustration only. Estimated closing cash = ₱0 opening + ₱34,279 payday − ₱26,821 bills. Real projections depend on your records and planned entries.</figcaption>
          </figure>
        </section>

        <section className={styles.capabilities} aria-label="What Buhay helps you track">
          <div><span className={styles.capabilityIndex}>01 / keep close</span><h2>Know what you have</h2><p>Record balances across cash, bank accounts and e-wallets without connecting them.</p></div>
          <div><span className={styles.capabilityIndex}>02 / look ahead</span><h2>Plan the month ahead</h2><p>See upcoming bills and paydays alongside estimated daily closing balances.</p></div>
          <div><span className={styles.capabilityIndex}>03 / stay yours</span><h2>Keep a clear record</h2><p>Review income, expenses and savings goals as you plan the next step.</p></div>
        </section>

        <section className={styles.trust} aria-label="Buhay privacy and control">
          <div><span className={styles.eyebrow}>Built for personal records</span><h2>Your records, your choices.</h2></div>
          <div className={styles.trustList}>
            <p><strong>No bank passwords</strong><span>You enter the balances and records you want to track.</span></p>
            <p><strong>You stay in control</strong><span>Export your records or request account deletion in Settings.</span></p>
            <p><strong>Account-based access</strong><span>Finance records are stored in the cloud under your signed-in account.</span></p>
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
