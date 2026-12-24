# Buhay UI/UX Audit - 2026-12-24

Scope: full app source review (pages, tabs, modals, popups, settings, onboarding, auth, landing, legal). Authenticated screens were reviewed through code; no signed-in browser session was available. Production build passes (`npm run build`).

This audit updates `docs/buhay-ui-ux-audit-2026-09-18.md`. Items already fixed there are marked **Resolved**. Open items are re-listed with current evidence.

## What improved since the prior audit

- Toast redesigned: solid card, 12px corners, close button, Undo action, pause on hover/focus, screen-reader live region (`src/components/AppFeedback.jsx`).
- Delete confirmations mention Undo; Savings goal delete restores via Undo (`src/pages/Savings.jsx`).
- Desktop sidebar now shows former "More" pages in collapsible groups; tablet breakpoint moved to 760px; crypto active state uses page + sub-tab (`src/pages/AppShell.jsx`).
- Mobile "More" sheet redesigned: anchored to bottom edge, grouped rows, internal scroll, focus handling (`src/pages/AppShell.jsx`, `AppShell.module.css`). PR #15 merged.
- Settings overhauled: savings goals moved to Savings page; feedback/about/donations collapsed into Support & About; split into section components under `src/components/settings/`; unused state removed; duplicate CSS override blocks removed (`src/pages/Settings.jsx`).
- Bills drawer now uses `.drawerContent` (prior P1 resolved).
- Button sizing normalized in touched controls.

## Still open (high priority)

### P1 - Dialog behavior still inconsistent across money flows

Evidence:
- `ModalShell` is used by: CryptoPortfolio, Savings, Debts, Budget, History, AccountEditorModal, QuickAdjustModal, TransferModal, SettingsModal.
- Pages that still build their own overlay/card with createPortal and custom classes: Accounts, Bills, Calendar, Recurring, Settings (modal wrapper).
- Escape handling, focus trap, and focus restoration exist in some (mobile More sheet, History edit/details) but not all.

Impact: keyboard and screen reader users get different behavior per dialog; money-moving flows (transfer, account edit, quick add) are highest risk.

Recommended fix: migrate remaining dialogs to `ModalShell` or a shared shell; add Escape + focus trap + restoration everywhere.

### P1 - Missing CSS classes still referenced in JSX

Evidence (0 CSS definitions):
- `src/pages/Accounts.jsx` `syncNoticeCopy`
- `src/pages/Breakdown.jsx` `breakdownPage`
- `src/pages/Budget.jsx` `budgetPage`
- `src/pages/Calendar.jsx` `hasData`, `manualBalancePin`
- `src/pages/CryptoPortfolio.jsx` `heroPnlWrap`
- `src/pages/History.jsx` `summaryCardButton`
- `src/pages/Settings.jsx` `goalItemCard` (legacy; should be removed if unused)

Impact: those elements render unstyled; minor visual drift; dead selectors.

Recommended fix: either add the classes or remove the references; verify each is still used.

### P2 - Auth and onboarding fields still weakly labeled

Evidence: prior audit noted inputs lack matching `id`/`htmlFor`; some onboarding fields rely on placeholders.

Impact: weaker screen reader and autofill support.

Recommended fix: add stable ids and matching labels; avoid placeholder-only required fields.

### P2 - Legal copy vs. export reality

Evidence: Privacy/Terms mention encrypted JSON backups; `Settings.jsx` exports a plain `application/json` blob from `JSON.stringify`.

Impact: trust issue; users may believe exports are encrypted.

Recommended fix: change copy to "plain JSON export" or implement real encryption separately.

### P2 - Green text contrast on white

Evidence: bright green tokens used for income/positive/cleared states; small financial text can be soft.

Impact: readability in dense finance screens.

Recommended fix: separate fill green from text green; use darker green for small text and values.

### P2 - Landing CTA and header (carried over)

Evidence: prior findings about `/signup` route and header wrapping; verify current state of `LandingPage.jsx` and `App.jsx` routes.

Recommended fix: ensure primary CTA opens create-account mode; compact header earlier; prevent CTA wrapping.

### P2 - Calendar mobile money labels

Evidence: `.cellBalance` at 8px, dropping to 7.5px with tight letter spacing.

Recommended fix: abbreviate amounts in cells (e.g. 1.2k); show full amount in selected-day detail; set a readable floor.

### P2 - Touch targets not uniformly protected

Evidence: coarse-pointer rule in `src/index.css`; module CSS still sets smaller heights in some controls.

Recommended fix: one shared sizing rule for app actions; touch override that wins in module CSS.

## Visual system findings

### P3 - Radius/border/shadow inconsistency

Evidence: cards use 16/18/20/24/28/32/36px radii; mixed border weights and shadows; nested white panels with faint borders.

Recommended fix: define a small radius scale (8/12/16/20); reduce nested borders; accent borders only for active/warning.

### P3 - CSS override layers

Evidence: Settings CSS had duplicate override blocks (removed in overhaul); other pages may still have late override sections.

Recommended fix: consolidate repeated visual rules into tokens/components; remove stale overrides after replacing base styles.

### P3 - Landing delays product preview

Evidence: product preview starts below first viewport on mobile; hero is marketing-heavy.

Recommended fix: bring a tighter product preview into first viewport; shorten supporting copy.

### P3 - Landing demo data consistency

Evidence: hardcoded preview values; budget preview clamps spending to limit.

Recommended fix: treat preview as one consistent sample dataset; allow over-budget examples.

## Settings-specific notes

- Savings goals editor removed from Settings; goals now live on Savings page. Verify no stale references to `goalItemCard`.
- Support & About card collapses feedback/about/donations. Verify links still work.
- Category filter tabs: all, account, preferences, data, support, danger. Verify each section renders under the right tab.

## Navigation notes

- Bottom nav hides while mobile More sheet is open; sheet is now anchored to bottom edge. Verify no gap remains.
- Desktop sidebar groups: Finance (Calendar, Accounts, Recurring, History) and Planning (Budgets, Savings goals, Debt & cards) and Insights & tools (Crypto, Insights). Verify collapse state persists.
- "More" bottom tab active state when on a More page: verify.

## Accessibility inventory (quick)

- Modals with role/aria: AppFeedback, DetailsModal, TransactionComposer, QuickAddModal, NotificationBell, Bills, Calendar, AppShell mobile sheet.
- Missing or partial: Accounts (custom overlay), Recurring, Crypto dialogs, Settings modal wrapper. Verify focus management.
- Screen reader live region: toast uses sr-only region; verify it announces.

## New findings from recent changes

1. Mobile More sheet: now anchored bottom; verify safe-area padding on devices with home indicator.
2. Settings split into 6 section components; verify no prop drilling regressions and that section components receive all needed props.
3. Toast pause on hover/focus: verify timer resumes correctly and does not leave stale toasts.
4. Undo on goal delete uses `fsAdd`; verify restored goal appears in list without manual refresh.

## Recommended fix order

1. Migrate remaining dialogs to shared modal shell (Accounts, Bills, Calendar, Recurring, Settings).
2. Fix missing CSS class references (remove or add).
3. Auth/onboarding labels and legal export copy.
4. Touch target sizing rule.
5. Calendar mobile money label strategy.
6. Landing CTA/header and preview hierarchy.
7. Radius/border/shadow token consolidation.
8. Green text contrast token.

## Audit limits

- Authenticated app not visually exercised with real data.
- No screen reader, physical device, or dark-theme browser pass.
- No end-to-end or unit tests added. Build passes.