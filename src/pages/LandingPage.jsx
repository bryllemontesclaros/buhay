import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { Link, useNavigate } from 'react-router-dom'
import RouteMeta from '../components/RouteMeta'
import BrandLogo from '../components/BrandLogo'
import { auth } from '../lib/firebase'

export default function LandingPage() {
  const navigate = useNavigate()
  const [isSignedIn, setIsSignedIn] = useState(false)

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, user => {
      setIsSignedIn(Boolean(user))
    })
    return unsub
  }, [])

  function handleStart() {
    navigate(isSignedIn ? '/app' : '/signup')
  }

  return (
    <div style={{ minHeight: '100dvh', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'var(--font-body)' }}>
      <RouteMeta
        title="Buhay — Future Cashflow & Personal Finance"
        description="See your future cashflow, track accounts and debts, and stay ahead of recurring bills."
      />

      {/* 1. TOP NAV */}
      <header style={{ maxWidth: 1040, margin: '0 auto', padding: '20px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
        <BrandLogo to="/" />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            onClick={() => navigate('/login')}
            style={{ height: 38, padding: '0 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={handleStart}
            style={{ height: 38, padding: '0 16px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: 'var(--accent-contrast)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
          >
            {isSignedIn ? 'Open App' : 'Start Free'}
          </button>
        </div>
      </header>

      {/* 2. HERO */}
      <main style={{ maxWidth: 1040, margin: '0 auto', padding: '48px 24px 64px', display: 'grid', gap: 56 }}>
        <section style={{ maxWidth: 680, display: 'grid', gap: 20 }}>
          <h1 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(34px, 5vw, 52px)', fontWeight: 800, lineHeight: 1.06, letterSpacing: '-0.04em', margin: 0 }}>
            See your future cashflow, not just past spending.
          </h1>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: 'var(--text2)', maxWidth: '58ch', margin: 0 }}>
            Buhay combines a daily cashflow calendar, accounts &amp; credit card debt tracking, and recurring bills into one fast, minimalist workspace.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', paddingTop: 4 }}>
            <button
              type="button"
              onClick={handleStart}
              style={{ height: 46, padding: '0 22px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: 'var(--accent-contrast)', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
            >
              {isSignedIn ? 'Go to Dashboard' : 'Start Free'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              style={{ height: 46, padding: '0 18px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
            >
              Sign in
            </button>
          </div>
        </section>

        {/* 3. CORE PILLARS */}
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
          <div style={{ padding: 20, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Cashflow Calendar</div>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--text2)' }}>
              See your projected cash balance and net worth for any day this month or next year.
            </p>
          </div>
          <div style={{ padding: 20, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Accounts &amp; Credit Cards</div>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--text2)' }}>
              Track banks, e-wallets, crypto, and credit card statement cycles in one clean view.
            </p>
          </div>
          <div style={{ padding: 20, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Recurring &amp; Bills</div>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--text2)' }}>
              Automate monthly bills and paydays so you always know what&apos;s left unallocated.
            </p>
          </div>
        </section>
      </main>

      {/* 4. FOOTER */}
      <footer style={{ maxWidth: 1040, margin: '0 auto', padding: '24px', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--text3)' }}>
        <span>© {new Date().getFullYear()} Buhay</span>
        <div style={{ display: 'flex', gap: 16 }}>
          <Link to="/privacy" style={{ color: 'var(--text2)', textDecoration: 'none' }}>Privacy</Link>
          <Link to="/terms" style={{ color: 'var(--text2)', textDecoration: 'none' }}>Terms</Link>
          <Link to="/login" style={{ color: 'var(--text2)', textDecoration: 'none' }}>Sign in</Link>
        </div>
      </footer>
    </div>
  )
}
