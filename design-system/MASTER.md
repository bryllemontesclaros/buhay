# Buhay Interface System

This file records the applied design direction for the Buhay personal-finance app. It follows the public Impeccable principles for distinct **Persuade** (landing) and **Operate** (dashboard) surfaces: communicate the product clearly, then make the working interface efficient and legible.

## Product and audience

Buhay helps people track account balances, record transactions, and understand the effect of scheduled income, expenses, and transfers on future cashflow.

## Applied design

- **Landing:** product-first headline, plain benefit statement, a labeled sample calendar, and short unboxed summaries of accounts, cashflow, and history.
- **App:** evergreen navigation rail, bright working canvas, full-width monthly calendar, and contextual selected-day panel.
- **Density:** medium-dense for the month view and transaction rows; compact controls with a minimum 40px target where space allows.
- **Typography:** Plus Jakarta Sans for interface text; IBM Plex Mono and tabular numerals for financial values.
- **Color:** pale green-gray and white surfaces; emerald for positive cashflow and primary actions; coral-red for expenses/debt; amber for due states; blue for transfers.
- **Shape:** 4-8px corners for controls and panels; use alignment, whitespace, and hairline borders instead of repeated nested cards.
- **Motion:** restrained state feedback; honor reduced-motion settings.

## UX rules

- Keep exact balances visible in the selected-day view; on narrow calendar cells show a compact amount without ellipsis.
- Label actual and projected values clearly and distinguish them by text as well as color.
- Keep navigation and common transaction actions reachable on touch screens.
- Use visible keyboard focus and preserve semantic button, link, and dialog behavior.

## Scope guardrails

Visual work must preserve existing routes, account calculations, forecast logic, bill and recurrence identities, Firestore contracts, authentication, and saved user data. Do not migrate or delete financial records as part of a design change.
