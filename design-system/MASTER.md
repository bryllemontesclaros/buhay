# Buhay Design System

Generated for the existing Buhay React finance app using the product-specific reasoning, token reuse, and UX audit workflow described by [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill). The generator CLI is not installed in this workspace; this is the hand-applied system, not CLI output.

## Product and audience

Buhay helps people track cash accounts and understand upcoming income, expenses, transfers, and debt obligations. The primary workflow is: check a balance, inspect its daily forecast, then record an actual transaction when it happens.

## Recommended system

- **Pattern:** finance dashboard with a persistent primary navigation, dense calendar workspace, contextual selected-day details, and direct transaction actions.
- **Style:** minimal, Swiss-inspired utility UI. Favor alignment, hierarchy, readable numbers, and restrained surfaces over decorative panels.
- **Density:** medium-dense for repeated financial rows; give money values and primary actions enough room on mobile.
- **Typography:** retain Plus Jakarta Sans for UI and IBM Plex Mono for amounts; use tabular numerals for comparable balances.
- **Palette:** neutral gray-green surfaces; emerald for primary actions and positive cashflow; red for expenses/debt; amber for due states; blue for transfers. Never use color alone to encode status.
- **Surfaces:** white/light neutral surfaces in light mode and near-black green-gray in dark mode; one-pixel borders, 4-8px control/card corners, minimal shadow only for overlays.
- **Motion:** short state feedback; no attention-seeking loops; respect `prefers-reduced-motion`.

## UX rules

- Separate actual balances from projections in labels and summaries.
- Keep frequent actions visible; less common management actions stay contextual.
- Avoid placeholder/template transaction copy that obscures the name and amount.
- Prefer consistent alignment for currency, dates, and status.
- Allow labels, badges, and amounts to reflow without clipping at 320px and under text zoom.
- Use visible keyboard focus and at least 44px touch targets for interactive controls.
- Use inline SVG iconography or text labels; do not use emoji as interface icons.

## Scope guardrails

Visual changes must preserve existing routes, calculations, recurrence and bill identities, Firestore contracts, authentication, and saved user data. Update semantic tokens before introducing new colors; migrate component styles in small, reviewable batches.
