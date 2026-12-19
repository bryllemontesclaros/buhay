# Buhay Design Direction

## Product feel

Buhay is a personal-finance workspace for knowing today's balances and seeing how scheduled money changes the days ahead. The interface should feel calm, trustworthy, and direct: money is the content, not decoration.

## Two surfaces

- **Landing page, Persuade:** lead with the product name and a plain-language promise; show the calendar as the primary visual; label all demonstration values as sample data; keep feature summaries unboxed and brief.
- **Signed-in app, Operate:** prioritize daily cashflow, month navigation, legible balances, transaction context, and persistent navigation. Use a dense but readable calendar with a selected-day detail panel.

## Visual language

- Use a cool, pale green-gray workspace, white working surfaces, and deep evergreen navigation.
- Reserve emerald for primary actions and positive cashflow, coral-red for outflows and debt, amber for due states, and blue for transfers.
- Use Plus Jakarta Sans for interface text and IBM Plex Mono for monetary values; enable tabular numerals for comparisons.
- Keep cards and controls mostly square-cornered (4-8px). Use borders and spacing for structure; avoid nested cards, decorative gradients, and background textures.
- Support both light and dark themes without changing finance meaning or reducing contrast.

## Interaction and accessibility

- Preserve routes, calculations, recurrence behavior, persistence, authentication, and saved financial data during visual changes.
- Keep actual and projected balances explicitly labeled. Never rely on color alone to communicate transaction type or status.
- Keep primary controls reachable and comfortable on touch screens; show a clear keyboard focus ring; honor reduced-motion preferences.
- At narrow widths, keep every calendar amount legible without clipping; use the selected-day view for the exact full balance.
