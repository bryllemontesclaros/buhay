import { useEffect, useMemo, useRef, useState } from 'react'
import { createOfflineTransactionId } from '../lib/offlineQueue'
import { getComposerSubmitId, tryBeginTransactionSubmit, endTransactionSubmit } from '../lib/transactionComposerState'
import ModalShell from '../components/ui/ModalShell'
import { fsAdd, fsDel, fsUpdate, fsTransferAccounts, fsSetProfile } from '../lib/firestore'
import { fsTransferFiatToCrypto, fsTransferCryptoToFiat } from '../lib/api/cryptoTransfers'
import { createAccountFeedback } from '../lib/appFeedback'
import { fmt, maskMoney, playTick, today } from '../lib/utils'
import {
  calculatePortfolioMetrics,
  COIN_GRADIENTS,
  CRYPTO_WALLETS,
  DEFAULT_FOREX_RATE,
  formatCryptoValue,
  getAccountCryptoPreferences,
  getHoldingQuote,
  POPULAR_CRYPTO_COINS,
  searchCryptoCoins,
} from '../lib/crypto'
import styles from './CryptoPortfolio.module.css'
import SwipeableCard from '../components/SwipeableCard'
import TransferModal from '../components/modals/TransferModal'

const EMPTY_FORM = {
  coinId: 'bitcoin',
  symbol: 'BTC',
  name: 'Bitcoin',
  quantity: '',
  buyPrice: '',
  buyCurrency: 'USD',
  currentPrice: '',
  wallet: 'Binance',
  notes: '',
  isCustom: false,
}

export default function CryptoPortfolio({
  user,
  data = {},
  profile = {},
  privacyMode = false,
  onPricesUpdated = null,
  hideHeader = false,
}) {
  const { confirmApp, notifyApp } = createAccountFeedback(user?.uid)
  const holdings = useMemo(() => {
    return Array.isArray(data?.portfolioHoldings) ? data.portfolioHoldings.filter(Boolean) : []
  }, [data?.portfolioHoldings])

  const accounts = useMemo(() => {
    return Array.isArray(data?.accounts) ? data.accounts : []
  }, [data?.accounts])

  const [vsCurrency, setVsCurrency] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('buhay_crypto_vs_currency')
      if (saved === 'USD' || saved === 'PHP') return saved
    }
    return profile?.currency === 'USD' ? 'USD' : 'PHP'
  })

  // The shell has hydrated this authenticated user's profile. Cloud values
  // are authoritative; no previous browser session's quotes are merged into it.
  const { prices: userPrices, forexRate } = useMemo(() => getAccountCryptoPreferences(profile), [profile?.cryptoPrices, profile?.cryptoForexRate])

  const [filterTab, setFilterTab] = useState('active') // 'active' | 'all'

  // Transfer Modal State for Direct Cash Out / Buy
  const [showTransferModal, setShowTransferModal] = useState(false)
  const [transferSaving, setTransferSaving] = useState(false)
  const transferLock = useRef(false)
  const transferAttempt = useRef(null)
  const [transferForm, setTransferForm] = useState({
    fromAccountId: '',
    toAccountId: '',
    amount: '',
    date: today(),
    desc: '',
    tokenQty: '',
    customTokenQty: '',
    pricePerToken: 1,
  })

  function openQuickTransfer(holding = null) {
    playTick()
    const firstBank = accounts.find(a => a.type !== 'Credit Card') || accounts[0]
    setTransferForm({
      fromAccountId: holding ? `crypto:${holding._id || holding.id}` : (firstBank?._id || ''),
      toAccountId: holding ? (firstBank?._id || '') : (accounts[1]?._id || ''),
      amount: '',
      date: today(),
      desc: '',
      tokenQty: holding ? String(holding.quantity || '') : '',
      customTokenQty: '',
      pricePerToken: 1,
    })
    setShowTransferModal(true)
  }

  function swapTransferDirection() {
    playTick()
    setTransferForm(prev => ({
      ...prev,
      fromAccountId: prev.toAccountId,
      toAccountId: prev.fromAccountId,
    }))
  }

  async function handleTransferSubmit(e) {
    if (e) e.preventDefault()
    const fromId = String(transferForm.fromAccountId || '')
    const toId = String(transferForm.toAccountId || '')

    const isFromCrypto = fromId.startsWith('crypto:')
    const isToCrypto = toId.startsWith('crypto:') || toId.startsWith('new_crypto:')

    if (!fromId || !toId) {
      notifyApp({ title: 'Select source and target', message: 'Both source and destination are required.', tone: 'warning' })
      return
    }
    if (fromId === toId) {
      notifyApp({ title: 'Invalid selection', message: 'Source and destination must be different.', tone: 'warning' })
      return
    }

    if (!tryBeginTransactionSubmit(transferLock)) return
    setTransferSaving(true)
    try {
      if (isToCrypto) {
        const fiatAmount = Number(transferForm.amount) || 0
        if (fiatAmount <= 0) {
          notifyApp({ title: 'Check amount', message: 'Enter a transfer amount greater than zero.', tone: 'warning' })
          setTransferSaving(false)
          return
        }
        const fromAcc = accounts.find(a => a._id === fromId)
        if (!fromAcc) throw new Error('Source bank account not found.')
        if (Number(fromAcc.balance || 0) < fiatAmount) {
          notifyApp({ title: 'Insufficient balance', message: `${fromAcc.name} only has ${fmt(fromAcc.balance, s)}.`, tone: 'warning' })
          setTransferSaving(false)
          return
        }

        const effectiveTokens = Number(transferForm.customTokenQty || (fiatAmount / (transferForm.pricePerToken || 1)))
        await fsTransferFiatToCrypto(user.uid, {
          fromAccountId: fromId,
          toHoldingId: toId.startsWith('crypto:') ? toId.replace('crypto:', '') : null,
          coinId: transferForm.coinId,
          coinSymbol: transferForm.coinSymbol,
          coinName: transferForm.coinName,
          fiatAmount,
          tokenQty: effectiveTokens,
          pricePerToken: transferForm.pricePerToken,
          date: transferForm.date,
          desc: transferForm.desc,
          currency: s === '$' ? 'USD' : 'PHP',
        }, accounts, holdings)

        notifyApp({
          title: 'Crypto funded',
          message: `Added ${effectiveTokens.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${transferForm.coinSymbol} from ${fromAcc.name}.`,
          tone: 'success',
        })
      } else if (isFromCrypto) {
        const hId = fromId.replace('crypto:', '')
        const holding = holdings.find(h => (h._id || h.id) === hId)
        if (!holding) throw new Error('Source crypto holding not found.')
        const tokenQty = Number(transferForm.tokenQty) || 0
        const fiatAmount = Number(transferForm.amount) || 0
        if (tokenQty <= 0 || fiatAmount <= 0) {
          notifyApp({ title: 'Check details', message: 'Enter tokens to sell and cash proceeds.', tone: 'warning' })
          setTransferSaving(false)
          return
        }
        const toAcc = accounts.find(a => a._id === toId)
        if (!toAcc) throw new Error('Destination account not found.')

        await fsTransferCryptoToFiat(user.uid, {
          fromHoldingId: hId,
          toAccountId: toId,
          tokenQty,
          fiatAmount,
          pricePerToken: transferForm.pricePerToken,
          date: transferForm.date,
          desc: transferForm.desc,
          currency: s === '$' ? 'USD' : 'PHP',
        }, accounts, holdings)

        notifyApp({
          title: 'Cashed out to bank',
          message: `Deposited ${fmt(fiatAmount, s)} to ${toAcc.name} from selling ${tokenQty} ${holding.symbol}.`,
          tone: 'success',
        })
      } else {
        const amount = parseFloat(transferForm.amount)
        const fromAcc = accounts.find(a => a._id === fromId)
        const toAcc = accounts.find(a => a._id === toId)
        if (!fromAcc || !toAcc || !Number.isFinite(amount) || amount <= 0) throw new Error("Choose valid accounts and amount.")
        if (Number(fromAcc.balance || 0) < amount) {
          notifyApp({ title: 'Insufficient balance', message: `${fromAcc.name} only has ${fmt(fromAcc.balance, s)}.`, tone: 'warning' })
          setTransferSaving(false)
          return
        }
        await fsTransferAccounts(user.uid, {
          fromAccountId: fromId,
          toAccountId: toId,
          amount,
          date: transferForm.date,
          desc: transferForm.desc,
          operationId: getComposerSubmitId(transferAttempt, [user.uid, "account-transfer"], transferForm, createOfflineTransactionId),
        }, accounts)
        notifyApp({
          title: 'Transfer complete',
          message: `Moved ${fmt(amount, s)} from ${fromAcc.name} to ${toAcc.name}.`,
          tone: 'success',
        })
      }
      transferAttempt.current = null
      setShowTransferModal(false)
    } catch (err) {
      notifyApp({ title: 'Transfer failed', message: err.message || 'Could not complete transfer.', tone: 'error' })
    } finally {
      endTransactionSubmit(transferLock)
      setTransferSaving(false)
    }
  }

  // Quick Price Update Modal State
  const [showPriceModal, setShowPriceModal] = useState(false)
  const [priceSaving, setPriceSaving] = useState(false)
  const [priceForm, setPriceForm] = useState({})
  const [forexRateForm, setForexRateForm] = useState(String(forexRate))

  // Add / Edit Holding Modal State
  const [showHoldingModal, setShowHoldingModal] = useState(false)
  const [editHolding, setEditHolding] = useState(null)
  const [holdingForm, setHoldingForm] = useState(EMPTY_FORM)
  const [searchQuery, setSearchQuery] = useState('')

  // Persist currency preference
  function handleCurrencyToggle(curr) {
    playTick()
    setVsCurrency(curr)
    if (typeof window !== 'undefined') {
      localStorage.setItem('buhay_crypto_vs_currency', curr)
    }
  }

  // Calculate overall metrics
  const metrics = useMemo(() => {
    return calculatePortfolioMetrics(holdings, userPrices, vsCurrency, forexRate)
  }, [holdings, userPrices, vsCurrency, forexRate])

  // Sync prices with parent listeners
  useEffect(() => {
    if (typeof onPricesUpdated === 'function') {
      onPricesUpdated(userPrices)
    }
  }, [userPrices, onPricesUpdated])

  // ==========================================
  // QUICK PRICE UPDATE MODAL LOGIC
  // ==========================================
  function openPriceModal() {
    playTick()
    const initial = {}

    metrics.holdings.forEach(h => {
      const key = h.coinId || h.symbol.toLowerCase()
      initial[key] = h.currentPrice > 0 ? String(h.currentPrice) : ''
    })

    setPriceForm(initial)
    setForexRateForm(String(forexRate))
    setShowPriceModal(true)
  }

  function closePriceModal() {
    if (!priceSaving) setShowPriceModal(false)
  }

  function handlePriceInputChange(coinKey, val) {
    setPriceForm(prev => ({
      ...prev,
      [coinKey]: val,
    }))
  }

  function handleForexRateChange(value) {
    setForexRateForm(value)
  }

  async function saveQuickPrices() {
    if (priceSaving || !user?.uid) return
    playTick()
    const updated = {}
    const isUsd = vsCurrency === 'USD'
    const requestedRate = Number(forexRateForm)
    const nextForexRate = Number.isFinite(requestedRate) && requestedRate > 0 ? requestedRate : forexRate

    Object.entries(priceForm).forEach(([coinKey, priceVal]) => {
      const p = parseFloat(priceVal)
      if (Number.isFinite(p) && p > 0) {
        const quoteObj = {
          usd: isUsd ? p : p / nextForexRate,
          php: isUsd ? p * nextForexRate : p,
          source: 'manual',
          updatedAt: Date.now(),
        }
        updated[coinKey] = quoteObj
        updated[coinKey.toUpperCase()] = quoteObj
        updated[coinKey.toLowerCase()] = quoteObj
      }
    })

    setPriceSaving(true)
    try {
      // Merge only submitted price fields. An FX-only save must not replace
      // or erase valid existing quote data owned by this user.
      await fsSetProfile(user.uid, {
        ...(Object.keys(updated).length ? { cryptoPrices: updated } : {}),
        cryptoForexRate: nextForexRate,
      })
      setShowPriceModal(false)
      notifyApp({ title: 'Prices updated', message: 'Portfolio recalculated with your manual prices.', tone: 'positive' })
    } catch {
      notifyApp({ title: 'Prices not saved', message: 'Could not sync prices to your account. Please try again.', tone: 'error' })
    } finally {
      setPriceSaving(false)
    }
  }

  // Preview total value inside quick price modal
  const modalManualTotal = useMemo(() => {
    let total = 0
    metrics.holdings.forEach(h => {
      const key = h.coinId || h.symbol.toLowerCase()
      const enteredPrice = parseFloat(priceForm[key]) || h.currentPrice || 0
      total += h.qty * enteredPrice
    })
    return total
  }, [metrics.holdings, priceForm])

  // Lock background body scrolling when modal is open
  useEffect(() => {
    if (showHoldingModal || showPriceModal) {
      const prevBodyOverflow = document.body.style.overflow
      const prevHtmlOverflow = document.documentElement.style.overflow
      document.body.style.overflow = 'hidden'
      document.documentElement.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = prevBodyOverflow
        document.documentElement.style.overflow = prevHtmlOverflow
      }
    }
  }, [showHoldingModal, showPriceModal])

  // ==========================================
  // ADD / EDIT HOLDING MODAL LOGIC
  // ==========================================
  function openAddHolding() {
    playTick()
    setEditHolding(null)
    const defaultCoin = POPULAR_CRYPTO_COINS[0]

    setHoldingForm({
      ...EMPTY_FORM,
      coinId: defaultCoin.id,
      symbol: defaultCoin.symbol,
      name: defaultCoin.name,
      buyCurrency: vsCurrency,
      buyPrice: '',
      currentPrice: '',
    })
    setSearchQuery('')
    setShowHoldingModal(true)
  }

  function openEditHolding(h) {
    if (!h) return
    try {
      playTick()
      setEditHolding(h)
      const targetCurrency = String(h.holdingCurrency || h.currency || vsCurrency || 'USD').toUpperCase()
      const isUsd = targetCurrency === 'USD'
      
      const quote = getHoldingQuote(h, userPrices)
      let resolvedCurrentPrice = ''
      if (quote && (quote.usd !== undefined || quote.php !== undefined)) {
        resolvedCurrentPrice = isUsd 
          ? (quote.usd ?? (quote.php ? quote.php / forexRate : ''))
          : (quote.php ?? (quote.usd ? quote.usd * forexRate : ''))
      } else if (Number(h.currentPrice) > 0) {
        if (vsCurrency === 'PHP' && isUsd) {
          resolvedCurrentPrice = Number(h.currentPrice) / forexRate
        } else if (vsCurrency === 'USD' && !isUsd) {
          resolvedCurrentPrice = Number(h.currentPrice) * forexRate
        } else {
          resolvedCurrentPrice = h.currentPrice
        }
      }

      const rawBuy = h.rawBuyPrice ?? h.buyPrice ?? h.unitBuyPrice ?? ''
      const qtyVal = h.quantity ?? h.qty ?? h.shares ?? ''

      setHoldingForm({
        coinId: h.coinId || (h.symbol ? String(h.symbol).toLowerCase() : 'bitcoin'),
        symbol: String(h.symbol || 'BTC').toUpperCase(),
        name: h.name || h.symbol || 'Bitcoin',
        quantity: qtyVal !== '' ? String(qtyVal) : '',
        buyPrice: rawBuy !== '' ? String(rawBuy) : '',
        buyCurrency: targetCurrency,
        currentPrice: resolvedCurrentPrice !== '' ? String(resolvedCurrentPrice) : (rawBuy !== '' ? String(rawBuy) : ''),
        wallet: h.wallet || 'Binance',
        notes: h.notes || '',
        isCustom: Boolean(h.isCustom),
      })
      setSearchQuery('')
      setShowHoldingModal(true)
    } catch (err) {
      console.error('[CryptoPortfolio] Error opening edit holding modal:', err)
      setEditHolding(h)
      setHoldingForm({
        coinId: h?.coinId || 'bitcoin',
        symbol: String(h?.symbol || 'BTC').toUpperCase(),
        name: h?.name || 'Crypto',
        quantity: String(h?.quantity || h?.qty || 1),
        buyPrice: String(h?.buyPrice || h?.rawBuyPrice || ''),
        buyCurrency: vsCurrency,
        currentPrice: String(h?.currentPrice || ''),
        wallet: h?.wallet || 'Binance',
        notes: h?.notes || '',
        isCustom: false,
      })
      setShowHoldingModal(true)
    }
  }

  function closeHoldingModal() {
    setShowHoldingModal(false)
    setEditHolding(null)
    setHoldingForm(EMPTY_FORM)
  }

  function selectCoin(c) {
    playTick()
    setHoldingForm(prev => ({
      ...prev,
      coinId: c.id,
      symbol: c.symbol,
      name: c.name,
      isCustom: false,
    }))
  }

  async function handleSaveHolding() {
    const sym = (holdingForm.symbol || '').trim().toUpperCase()
    if (!sym) {
      notifyApp({ title: 'Enter symbol', message: 'Please enter a crypto symbol/ticker.', tone: 'warning' })
      return
    }
    const qty = parseFloat(holdingForm.quantity)
    if (!qty || qty <= 0 || isNaN(qty)) {
      notifyApp({ title: 'Invalid quantity', message: 'Please enter a valid quantity greater than 0.', tone: 'warning' })
      return
    }
    const buyP = parseFloat(holdingForm.buyPrice) || 0
    const currentP = parseFloat(holdingForm.currentPrice) || buyP

    const payload = {
      coinId: (holdingForm.coinId || sym).toLowerCase(),
      symbol: sym,
      name: holdingForm.name?.trim() || sym,
      quantity: qty,
      buyPrice: buyP,
      currentPrice: currentP,
      price: currentP,
      currency: holdingForm.buyCurrency || vsCurrency,
      wallet: holdingForm.wallet || 'Binance',
      notes: holdingForm.notes || '',
      isCustom: Boolean(holdingForm.isCustom),
      updatedAt: Date.now(),
    }

    const holdingId = editHolding?._id || editHolding?.id

    try {
      if (holdingId) {
        await fsUpdate(user.uid, 'portfolioHoldings', holdingId, payload)
        notifyApp({ title: 'Holding updated', message: `${payload.symbol} holding saved.`, tone: 'positive' })
      } else {
        await fsAdd(user.uid, 'portfolioHoldings', payload)
        notifyApp({ title: 'Holding added', message: `${payload.symbol} added to your portfolio.`, tone: 'positive' })
      }

      // Update user's price map with current price across all lookup keys
      if (currentP > 0) {
        const isUsd = (holdingForm.buyCurrency || vsCurrency) === 'USD'
        const quoteObj = {
          usd: isUsd ? currentP : currentP / forexRate,
          php: isUsd ? currentP * forexRate : currentP,
          source: 'manual',
          updatedAt: Date.now(),
        }
        const coinId = payload.coinId.toLowerCase()
        const symbol = payload.symbol.toUpperCase()
        const symLower = symbol.toLowerCase()
        const updated = { [coinId]: quoteObj, [symbol]: quoteObj, [symLower]: quoteObj }
        try {
          await fsSetProfile(user.uid, { cryptoPrices: updated })
        } catch {
          // The holding is already saved. Do not imply the full write failed
          // and invite a duplicate holding; its own current price is retained.
          notifyApp({ title: 'Holding saved; prices not updated', message: 'The holding is saved, but the shared price could not sync. Update prices again when connected.', tone: 'warning' })
        }
      }

      closeHoldingModal()
    } catch (err) {
      console.error('[CryptoPortfolio] Save error:', err)
      notifyApp({ title: 'Save failed', message: 'Could not save holding.', tone: 'danger' })
    }
  }

  async function handleDeleteHolding() {
    const holdingId = editHolding?._id || editHolding?.id
    if (!holdingId) return
    const symbol = editHolding?.symbol || 'holding'
    const name = editHolding?.name || 'Crypto'

    const confirmed = await confirmApp({
      title: `Delete ${symbol}?`,
      message: `Are you sure you want to remove this ${name} holding?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
    })
    if (!confirmed) return

    try {
      await fsDel(user.uid, 'portfolioHoldings', holdingId)
      notifyApp({ title: 'Holding deleted', message: `${symbol} removed.`, tone: 'neutral' })
      closeHoldingModal()
    } catch (err) {
      console.error('[CryptoPortfolio] Delete error:', err)
      notifyApp({ title: 'Delete failed', message: 'Could not delete holding.', tone: 'danger' })
    }
  }

  const s = metrics.currencySymbol
  const hasPnl = metrics.totalCostBasis > 0 && Math.abs(metrics.totalPnlAmount) > 0.05
  const isPnlPositive = metrics.totalPnlAmount >= 0

  const filteredCoins = useMemo(() => {
    return searchCryptoCoins(searchQuery)
  }, [searchQuery])

  const activeHoldings = useMemo(() => metrics.holdings.filter(h => h.qty > 0), [metrics.holdings])
  const zeroBalanceHoldings = useMemo(() => metrics.holdings.filter(h => h.qty <= 0), [metrics.holdings])
  const displayedHoldings = filterTab === 'active' ? activeHoldings : metrics.holdings

  const ALLOCATION_COLORS = ['#f7931a', '#627eea', '#14f195', '#38ef7d', '#375bd2', '#f4b728', '#ff007a', '#2775ca', '#e84142', '#4da2ff', '#0033ad']

  const renderCard = (h) => {
    const hasHoldingPnl = h.costBasis > 0 && Math.abs(h.pnlAmount) > 0.05
    const isHoldingPnlPos = h.pnlAmount >= 0
    const avatarBg = COIN_GRADIENTS[h.coinId] || 'linear-gradient(135deg, #3a3a4c, #222230)'
    const coinIcon = POPULAR_CRYPTO_COINS.find(c => c.id === h.coinId || c.symbol === h.symbol)?.icon || '🪙'

    return (
      <SwipeableCard
        key={h._id || h.id || h.symbol}
        onSwipeRight={() => openEditHolding(h)}
        rightLabel="Edit"
        rightIcon="✎"
        rightTone="success"
        onSwipeLeft={async () => {
          playTick()
          const confirmed = await confirmApp({
            title: 'Delete holding?',
            message: `Remove ${h.name} (${h.symbol}) from portfolio?`,
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel',
            tone: 'danger',
          })
          if (confirmed) {
            await fsDel(user.uid, 'portfolioHoldings', h._id || h.id)
            notifyApp({ title: 'Holding deleted', tone: 'success' })
          }
        }}
        leftLabel="Delete"
        leftIcon="✕"
        leftTone="danger"
        onDoubleTap={() => openEditHolding(h)}
      >
        <div className={styles.holdingCard}>
          <div className={styles.holdingCardMain}>
            <div className={styles.holdingLeft}>
              <div className={styles.coinAvatar} style={{ background: avatarBg }}>
                {coinIcon}
              </div>
              <div className={styles.coinInfo}>
                <div className={styles.coinHeader}>
                  <span className={styles.coinSymbol}>{h.symbol}</span>
                  <span className={styles.walletBadge}>{h.wallet}</span>
                  {h.qty <= 0 ? (
                    <span className={styles.soldPill}>Cashed Out</span>
                  ) : (
                    <span className={styles.shareBadge}>{h.allocationPct.toFixed(0)}%</span>
                  )}
                </div>
                <div className={styles.coinName}>{h.name}</div>
                <div className={styles.coinSub}>
                  {h.qty} {h.symbol} · {formatCryptoValue(h.currentPrice, s, 4)}/coin
                </div>
              </div>
            </div>

            <div className={styles.holdingRight}>
              <div className={styles.holdingTotal}>
                {privacyMode ? '••••' : formatCryptoValue(h.currentValue, s, 2)}
              </div>
              {hasHoldingPnl && (
                <div
                  className={`${styles.holdingPnl} ${
                    isHoldingPnlPos ? styles.badgePositive : styles.badgeNegative
                  }`}
                >
                  {isHoldingPnlPos ? '▲ +' : '▼ -'}{formatCryptoValue(Math.abs(h.pnlAmount), s, 2)} ({h.pnlPct.toFixed(1)}%)
                </div>
              )}
            </div>
          </div>

          <div className={styles.cardQuickActionsBar}>
            {h.qty > 0 && (
              <button
                type="button"
                className={styles.btnCardTransfer}
                onClick={(e) => { e.stopPropagation(); openQuickTransfer(h); }}
                title="Cash out to bank or move tokens"
              >
                ⇄ Cash Out
              </button>
            )}
            <button
              type="button"
              className={styles.cardMicroAction}
              onClick={(e) => { e.stopPropagation(); openPriceModal(); }}
              title="Update price"
            >
              ⚡ Price
            </button>
            <button
              type="button"
              className={styles.cardMicroAction}
              onClick={(e) => { e.stopPropagation(); openEditHolding(h); }}
              title="Edit holding"
            >
              ✎ Edit
            </button>
            <button
              type="button"
              className={`${styles.cardMicroAction} ${styles.cardMicroActionDanger}`}
              onClick={async (e) => {
                e.stopPropagation()
                const confirmed = await confirmApp({
                  title: 'Delete holding?',
                  message: `Remove ${h.name} (${h.symbol}) from portfolio?`,
                  confirmLabel: 'Delete',
                  cancelLabel: 'Cancel',
                  tone: 'danger',
                })
                if (confirmed) {
                  await fsDel(user.uid, 'portfolioHoldings', h._id || h.id)
                  notifyApp({ title: 'Holding deleted', tone: 'success' })
                }
              }}
              title="Delete holding"
              aria-label={`Delete ${h.name}`}
            >
              🗑
            </button>
          </div>
        </div>
      </SwipeableCard>
    )
  }

  return (
    <div className={styles.wrap}>
      {/* 1. COMMAND BAR (When inside tab hub) OR FULL HERO */}
      {hideHeader ? (
        <div className={styles.commandBar}>
          <div className={styles.commandMetrics}>
            <div className={styles.commandMetricGroup}>
              <span className={styles.commandLabel}>Total Crypto Assets</span>
              <div className={styles.commandValueRow}>
                <span className={styles.commandValue}>
                  {privacyMode ? '••••' : formatCryptoValue(metrics.totalCurrentValue, s, 2)}
                </span>
                {hasPnl && (
                  <span className={`${styles.pnlBadgeMini} ${isPnlPositive ? styles.badgePositive : styles.badgeNegative}`}>
                    {isPnlPositive ? '▲ +' : '▼ -'}{formatCryptoValue(Math.abs(metrics.totalPnlAmount), s, 2)} ({metrics.totalPnlPct.toFixed(1)}%)
                  </span>
                )}
              </div>
            </div>

            <div className={styles.currencyToggle} role="group" aria-label="Quote Currency">
              <button
                type="button"
                className={`${styles.currencyBtn} ${vsCurrency === 'PHP' ? styles.currencyBtnActive : ''}`}
                onClick={() => handleCurrencyToggle('PHP')}
              >
                ₱ PHP
              </button>
              <button
                type="button"
                className={`${styles.currencyBtn} ${vsCurrency === 'USD' ? styles.currencyBtnActive : ''}`}
                onClick={() => handleCurrencyToggle('USD')}
              >
                $ USD
              </button>
            </div>
          </div>

          {/* Inline Allocation Bar */}
          {metrics.holdings.length > 0 && (
            <div className={styles.commandAllocation}>
              <div className={styles.allocationBar}>
                {metrics.holdings.map((h, i) => (
                  <div
                    key={h._id || h.coinId || i}
                    className={styles.allocationSegment}
                    style={{
                      width: `${Math.max(2, h.allocationPct)}%`,
                      backgroundColor: ALLOCATION_COLORS[i % ALLOCATION_COLORS.length],
                    }}
                    title={`${h.symbol}: ${h.allocationPct.toFixed(1)}%`}
                  />
                ))}
              </div>
              <div className={styles.allocationLegendCompact}>
                {metrics.holdings.slice(0, 5).map((h, i) => (
                  <span key={h._id || h.coinId || i} className={styles.legendItemCompact}>
                    <span
                      className={styles.legendDot}
                      style={{ backgroundColor: ALLOCATION_COLORS[i % ALLOCATION_COLORS.length] }}
                    />
                    <strong>{h.symbol}</strong> {h.allocationPct.toFixed(0)}%
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className={styles.commandActions}>
            <button
              type="button"
              className={styles.btnSecondarySmall}
              onClick={() => openQuickTransfer()}
              title="Transfer funds or buy/sell crypto"
            >
              ⇄ Move Money
            </button>
            <button
              type="button"
              className={styles.btnSecondarySmall}
              onClick={openPriceModal}
              title="Set custom prices manually"
            >
              ✎ Prices
            </button>
            <button
              type="button"
              className={styles.btnPrimarySmall}
              onClick={openAddHolding}
            >
              + Add Coin
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.heroCard}>
          <div className={styles.heroTop}>
            <div className={styles.heroTag}>
              <span className={styles.heroTitle}>🪙 Crypto Portfolio</span>
            </div>

            <div className={styles.currencyToggle} role="group" aria-label="Quote Currency">
              <button
                type="button"
                className={`${styles.currencyBtn} ${vsCurrency === 'PHP' ? styles.currencyBtnActive : ''}`}
                onClick={() => handleCurrencyToggle('PHP')}
              >
                ₱ PHP
              </button>
              <button
                type="button"
                className={`${styles.currencyBtn} ${vsCurrency === 'USD' ? styles.currencyBtnActive : ''}`}
                onClick={() => handleCurrencyToggle('USD')}
              >
                $ USD
              </button>
            </div>
          </div>

          <div className={styles.heroMain}>
            <div className={styles.heroLabelRow}>
              <span className={styles.heroLabel}>Total Crypto Assets</span>
              <span className={styles.userValuationBadge}>Manual Valuation</span>
            </div>
            <div className={styles.heroValue}>
              {privacyMode ? '••••' : formatCryptoValue(metrics.totalCurrentValue, s, 2)}
            </div>

            <div className={styles.heroBottomRow}>
              <div className={styles.heroPnlWrap}>
                {hasPnl && (
                  <div className={`${styles.pnlBadge} ${isPnlPositive ? styles.badgePositive : styles.badgeNegative}`}>
                    <span>{isPnlPositive ? '▲ +' : '▼ -'}</span>
                    <span>{formatCryptoValue(Math.abs(metrics.totalPnlAmount), s, 2)}</span>
                    <span>({metrics.totalPnlPct.toFixed(1)}%) All-Time</span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className={styles.updatePricesBtn}
                  onClick={openPriceModal}
                  title="Update custom asset prices"
                >
                  ✎ Manual Prices
                </button>
              </div>
            </div>
          </div>

          {/* ASSET ALLOCATION BAR */}
          {metrics.holdings.length > 0 && (
            <div className={styles.allocationSection}>
              <div className={styles.allocationBar}>
                {metrics.holdings.map((h, i) => (
                  <div
                    key={h._id || h.coinId || i}
                    className={styles.allocationSegment}
                    style={{
                      width: `${Math.max(2, h.allocationPct)}%`,
                      backgroundColor: ALLOCATION_COLORS[i % ALLOCATION_COLORS.length],
                    }}
                    title={`${h.symbol}: ${h.allocationPct.toFixed(1)}%`}
                  />
                ))}
              </div>
              <div className={styles.allocationLegend}>
                {metrics.holdings.slice(0, 5).map((h, i) => (
                  <div key={h._id || h.coinId || i} className={styles.legendItem}>
                    <span
                      className={styles.legendDot}
                      style={{ backgroundColor: ALLOCATION_COLORS[i % ALLOCATION_COLORS.length] }}
                    />
                    <span>{h.symbol}</span>
                    <span className={styles.legendPct}>{h.allocationPct.toFixed(0)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. HOLDINGS GRID / LIST */}
      {metrics.holdings.length === 0 ? (
        <div className={styles.emptyState}>
          <div className={styles.emptyIcon}>🪙</div>
          <div className={styles.emptyTitle}>No crypto holdings yet</div>
          <div className={styles.emptyDesc}>
            Track your Bitcoin, Ethereum, Solana, LINK, HYPE, TAO, and other tokens with prices you control.
          </div>
          <button type="button" className={styles.addBtn} onClick={openAddHolding}>
            + Add your first coin
          </button>
        </div>
      ) : (
        <div>
          {zeroBalanceHoldings.length > 0 && (
            <div className={styles.filterPillsRow}>
              <button
                type="button"
                className={`${styles.filterPill} ${filterTab === 'active' ? styles.filterPillActive : ''}`}
                onClick={() => { playTick(); setFilterTab('active'); }}
              >
                Active Holdings ({activeHoldings.length})
              </button>
              <button
                type="button"
                className={`${styles.filterPill} ${filterTab === 'all' ? styles.filterPillActive : ''}`}
                onClick={() => { playTick(); setFilterTab('all'); }}
              >
                All Holdings ({metrics.holdings.length})
              </button>
            </div>
          )}
          <div className={styles.holdingsGrid}>
            {displayedHoldings.map(renderCard)}
          </div>
        </div>
      )}

      {/* 3. QUICK PRICE UPDATE MODAL */}
      <ModalShell
        isOpen={showPriceModal}
        onClose={closePriceModal}
        closeOnEscape={!priceSaving}
        closeOnBackdrop={!priceSaving}
        title={`Update Manual Prices (${vsCurrency})`}
        overlayClassName={styles.modalOverlay}
        className={styles.modalContent}
      >
        {({ titleId }) => (<>
          <div className={styles.modalHeader}>
            <div id={titleId} className={styles.modalTitle}>✎ Update Manual Prices ({vsCurrency})</div>
            <button type="button" className={styles.modalClose} onClick={closePriceModal}>✕</button>
          </div>

            <div className={styles.quickPriceDesc}>
              Enter the current price for each token and the USD-to-PHP rate used for conversion. Values are saved to your profile and used for portfolio totals and transfer previews.
            </div>

            <div className={styles.quickPriceList}>
              <div className={styles.quickPriceItem}>
                <div className={styles.quickPriceCoin}>
                  <div>
                    <div className={styles.quickPriceSymbol}>USD to PHP</div>
                    <div className={styles.quickPriceQty}>Manual conversion rate</div>
                  </div>
                </div>
                <div className={styles.quickPriceInputWrap}>
                  <div className={styles.inputPrefixWrap}>
                    <span className={styles.inputPrefix}>$1 = ₱</span>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      className={styles.quickInput}
                      value={forexRateForm}
                      onChange={e => handleForexRateChange(e.target.value)}
                      aria-label="US dollar to Philippine peso exchange rate"
                    />
                  </div>
                  <div className={styles.quickItemTotal}>Used only for currency conversion</div>
                </div>
              </div>
              {metrics.holdings.map(h => {
                const key = h.coinId || h.symbol.toLowerCase()
                const val = priceForm[key] !== undefined ? priceForm[key] : (h.currentPrice || '')
                const numVal = parseFloat(val) || 0
                const computedVal = h.qty * numVal
                const coinIcon = POPULAR_CRYPTO_COINS.find(c => c.id === h.coinId || c.symbol === h.symbol)?.icon || '🪙'

                return (
                  <div key={h._id || key} className={styles.quickPriceItem}>
                    <div className={styles.quickPriceCoin}>
                      <span className={styles.quickPriceIcon}>{coinIcon}</span>
                      <div>
                        <div className={styles.quickPriceSymbol}>{h.symbol}</div>
                        <div className={styles.quickPriceQty}>{h.qty} {h.symbol}</div>
                      </div>
                    </div>

                    <div className={styles.quickPriceInputWrap}>
                      <div className={styles.inputPrefixWrap}>
                        <span className={styles.inputPrefix}>{s}</span>
                        <input
                          type="number"
                          step="any"
                          className={styles.quickInput}
                          value={val}
                          onChange={e => handlePriceInputChange(key, e.target.value)}
                          placeholder="0.00"
                        />
                      </div>
                      <div className={styles.quickItemTotal}>
                        Total: {formatCryptoValue(computedVal, s, 2)}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className={styles.quickModalFooter}>
              <div className={styles.quickTotalPreview}>
                <span>Updated Total:</span>
                <strong>{formatCryptoValue(modalManualTotal, s, 2)}</strong>
              </div>
              <div className={styles.modalActions}>
                <button type="button" className={styles.btnSecondary} disabled={priceSaving} onClick={closePriceModal}>Cancel</button>
                <button type="button" className={styles.btnPrimary} disabled={priceSaving} onClick={saveQuickPrices}>{priceSaving ? 'Saving...' : 'Save Prices'}</button>
              </div>
            </div>
        </>)}
      </ModalShell>

      {/* 4. ADD / EDIT HOLDING MODAL */}
      <ModalShell
        isOpen={showHoldingModal}
        onClose={closeHoldingModal}
        title="Manage Holding"
        overlayClassName={styles.modalOverlay}
        className={styles.modalContent}
      >
        {({ titleId }) => (<>
          <div className={styles.modalHeader}>
            <div id={titleId} className={styles.modalTitle}>
                {editHolding ? `Edit ${editHolding.symbol}` : 'Add Crypto Holding'}
              </div>
              <button type="button" className={styles.modalClose} onClick={closeHoldingModal}>✕</button>
            </div>

            {/* COIN SELECTOR */}
            {!editHolding && (
              <div className={styles.formGroup}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label className={styles.label} style={{ margin: 0 }}>
                    {holdingForm.isCustom ? 'Custom Token / Coin Ticker' : 'Select Cryptocurrency'}
                  </label>
                  <button
                    type="button"
                    style={{
                      background: holdingForm.isCustom ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'color-mix(in srgb, var(--text2) 10%, transparent)',
                      border: `1px solid ${holdingForm.isCustom ? 'var(--accent)' : 'var(--border)'}`,
                      color: holdingForm.isCustom ? 'var(--accent)' : 'var(--text2)',
                      borderRadius: '999px',
                      padding: '3px 10px',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4
                    }}
                    onClick={() => {
                      playTick()
                      setHoldingForm(prev => ({
                        ...prev,
                        isCustom: !prev.isCustom,
                        symbol: !prev.isCustom ? (searchQuery.trim().toUpperCase() || '') : 'BTC',
                        name: !prev.isCustom ? (searchQuery.trim() || '') : 'Bitcoin',
                        coinId: !prev.isCustom ? (searchQuery.trim().toLowerCase() || '') : 'bitcoin',
                      }))
                    }}
                  >
                    {holdingForm.isCustom ? 'Switch to Popular Coins' : '✍️ Custom Ticker / Token'}
                  </button>
                </div>

                {!holdingForm.isCustom ? (
                  <>
                    <input
                      type="text"
                      className={styles.input}
                      placeholder="Search BTC, ETH, LINK, HYPE, TAO, SOL..."
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                    />

                    <div className={styles.coinPillsWrap}>
                      {filteredCoins.slice(0, 12).map(c => (
                        <button
                          key={c.id}
                          type="button"
                          className={`${styles.coinPill} ${!holdingForm.isCustom && holdingForm.coinId === c.id ? styles.coinPillActive : ''}`}
                          onClick={() => selectCoin(c)}
                        >
                          <span>{c.icon}</span>
                          <span>{c.symbol}</span>
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`${styles.coinPill} ${holdingForm.isCustom ? styles.coinPillActive : ''}`}
                        onClick={() => {
                          playTick()
                          const val = searchQuery.trim().toUpperCase()
                          setHoldingForm(prev => ({
                            ...prev,
                            coinId: val.toLowerCase(),
                            symbol: val,
                            name: val,
                            isCustom: true,
                          }))
                        }}
                      >
                        <span>🪙</span>
                        <span>{searchQuery.trim() ? `Use "${searchQuery.trim().toUpperCase()}"` : 'Custom Token'}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10, marginTop: 4 }}>
                    <div>
                      <label className={styles.label} style={{ fontSize: 11 }}>Ticker / Symbol</label>
                      <input
                        type="text"
                        className={styles.input}
                        placeholder="e.g. BP, TKN"
                        value={holdingForm.symbol}
                        onChange={e => {
                          const val = e.target.value.trim().toUpperCase()
                          setHoldingForm(prev => ({
                            ...prev,
                            symbol: val,
                            coinId: val.toLowerCase(),
                            isCustom: true,
                          }))
                        }}
                        required
                        autoFocus
                      />
                    </div>
                    <div>
                      <label className={styles.label} style={{ fontSize: 11 }}>Token Name</label>
                      <input
                        type="text"
                        className={styles.input}
                        placeholder="e.g. Backpack Token"
                        value={holdingForm.name}
                        onChange={e => {
                          setHoldingForm(prev => ({
                            ...prev,
                            name: e.target.value,
                            isCustom: true,
                          }))
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {editHolding && editHolding.isCustom && (
              <div className={styles.formGroup}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
                  <div>
                    <label className={styles.label} style={{ fontSize: 11 }}>Ticker / Symbol</label>
                    <input
                      type="text"
                      className={styles.input}
                      value={holdingForm.symbol}
                      onChange={e => {
                        const val = e.target.value.trim().toUpperCase()
                        setHoldingForm(prev => ({ ...prev, symbol: val, coinId: val.toLowerCase(), isCustom: true }))
                      }}
                      required
                    />
                  </div>
                  <div>
                    <label className={styles.label} style={{ fontSize: 11 }}>Token Name</label>
                    <input
                      type="text"
                      className={styles.input}
                      value={holdingForm.name}
                      onChange={e => setHoldingForm(prev => ({ ...prev, name: e.target.value, isCustom: true }))}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* ROW 1: QUANTITY + WALLET */}
            <div className={styles.formRow2}>
              <div className={styles.formGroup}>
                <label className={styles.label}>Quantity Held</label>
                <input
                  type="number"
                  step="any"
                  className={styles.input}
                  placeholder="e.g. 1.0715"
                  value={holdingForm.quantity}
                  onChange={e => setHoldingForm(prev => ({ ...prev, quantity: e.target.value }))}
                  required
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Wallet / Exchange</label>
                <select
                  className={styles.select}
                  value={holdingForm.wallet}
                  onChange={e => setHoldingForm(prev => ({ ...prev, wallet: e.target.value }))}
                >
                  {CRYPTO_WALLETS.map(w => (
                    <option key={w} value={w}>{w}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* ROW 2: BUY PRICE & CURRENCY */}
            <div className={styles.formRow2}>
              <div className={styles.formGroup}>
                <label className={styles.label}>Buy Price per Coin</label>
                <input
                  type="number"
                  step="any"
                  className={styles.input}
                  placeholder="e.g. 2400.00"
                  value={holdingForm.buyPrice}
                  onChange={e => setHoldingForm(prev => ({ ...prev, buyPrice: e.target.value }))}
                />
              </div>

              <div className={styles.formGroup}>
                <label className={styles.label}>Buy Currency</label>
                <select
                  className={styles.select}
                  value={holdingForm.buyCurrency}
                  onChange={e => setHoldingForm(prev => ({ ...prev, buyCurrency: e.target.value }))}
                >
                  <option value="USD">$ USD</option>
                  <option value="PHP">₱ PHP</option>
                </select>
              </div>
            </div>

            {/* ROW 3: CURRENT ASSET PRICE */}
            <div className={styles.formGroup}>
              <label className={styles.label}>Current Asset Price ({holdingForm.buyCurrency})</label>
              <input
                type="number"
                step="any"
                className={styles.input}
                placeholder="e.g. 2513.45"
                value={holdingForm.currentPrice}
                onChange={e => setHoldingForm(prev => ({ ...prev, currentPrice: e.target.value }))}
              />
            </div>

            {/* MODAL ACTIONS */}
            <div className={styles.modalActions}>
              {editHolding && (
                <button
                  type="button"
                  className={styles.btnDanger}
                  onClick={handleDeleteHolding}
                >
                  Delete
                </button>
              )}
              <div style={{ flex: 1 }} />
              <button type="button" className={styles.btnSecondary} onClick={closeHoldingModal}>
                Cancel
              </button>
              <button type="button" className={styles.btnPrimary} onClick={handleSaveHolding}>
                {editHolding ? 'Save Changes' : 'Add Holding'}
              </button>
            </div>
        </>)}
      </ModalShell>

      <TransferModal
        showTransferModal={showTransferModal}
        onClose={() => setShowTransferModal(false)}
        transferForm={transferForm}
        setTransferForm={setTransferForm}
        transferSaving={transferSaving}
        handleTransferSubmit={handleTransferSubmit}
        swapTransferDirection={swapTransferDirection}
        accounts={accounts}
        holdings={holdings}
        cryptoPriceMap={userPrices}
        vsCurrency={vsCurrency}
        s={s}
        fmt={fmt}
      />
    </div>
  )
}
