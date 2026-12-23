# Buhay Design Direction

## Product feel

Buhay is a personal-finance workspace for knowing today's balances and seeing how scheduled money changes the days ahead. The interface should feel calm, trustworthy, and direct: money is the content, not decoration.

## Visual world: Daylight ledger

A paper-and-ink finance desk. Everyday use happens in daylight, so light mode is the primary world: warm paper, dark ink, one bottle-green accent. Dark mode is the same desk at night: deep ink surfaces with paper-colored text. The look is editorial, not glossy. Rules, spacing, and type carry the structure; gradients, glow, glass, and bounce do not.

### Palette

- **Light:** paper `#f3eee3`, raised paper `#fffcf4`, deep paper `#e9e2d2`, rule lines `#dfd6c2` and `#c9bda3`, ink `#1c2a24`, muted ink `#4e5d55` and `#66746c`.
- **Dark:** ink background `#101512`, surface `#161d19`, raised `#1c2520`, rules `#2c3833` and `#3d4c45`, paper text `#f2ede1`, muted `#b6c0b6` and `#8c9a90`.
- **Accent:** bottle green `#175c43` on light, `#8ac7aa` on dark. Used for primary actions and positive cashflow.
- **Meaning colors:** deep green for income, brick red for expenses and debt, amber for due states, slate blue for transfers. Never use color alone to show type or status.
- **Story panels:** fixed deep ink `#16241e` with paper text. Used on sign-in and onboarding side panels.

### Typography

- **Display (headings, brand, page titles):** Fraunces, weight 600. Used at large sizes with tight line height and slight negative tracking.
- **Interface and body:** Plus Jakarta Sans.
- **Money values:** IBM Plex Mono with tabular, lining numerals. Amounts align by column.
- Body copy stays near 65 characters per line; working text is 14–15px, with 16px as the input floor.

### Shape and depth

- Corners are architectural: 4–12px for cards and panels, 8px for controls. Pills only for chips and tags.
- Cards use a 1px rule and one soft offset shadow. No nested cards, no colored halo shadows, no glass blur as decoration.
- Avoid a colored bar down one side of a rounded box. Use a tinted fill, a full border, or a leading label.
- One emphasis per view: a heading or a key amount. Everything else steps down.

### Motion

- Exponential ease-out only: `cubic-bezier(0.16, 1, 0.3, 1)` and `cubic-bezier(0.22, 1, 0.36, 1)`.
- No bounce, spring overshoot, or elastic easing.
- Hover and press may shift by 1–2px. Honor `prefers-reduced-motion`.

### Browser surfaces

- Theme the selection color, caret, scrollbars, accent-color, and focus ring from the palette.
- Focus ring is a 2px accent outline with a soft 4px accent glow.
- Headings use balanced wrapping; paragraphs use pretty wrapping.

## Two surfaces

- **Landing, Persuade:** a masthead with the brand and two actions, one large promise headline in Fraunces, a sample calendar beside it marked "Sample data", a ruled row of three short capability notes, and a small footer. No background glow or grid pattern.
- **Signed-in app, Operate:** evergreen ink sidebar with paper text, a paper working surface, dense but readable calendar, and a selected-day detail panel. The shell uses the shared tokens above.

## Critique fixes applied (Impeccable scan, December 2026)

- Removed the two-axis grid background on sign-in.
- Replaced gradient text on the legacy clean landing styles with a solid accent color.
- Replaced the side-border date-group header on Calendar with a tinted fill and full border.
- Removed all bounce and elastic easing tokens and hard-coded uses.
- Removed eyebrow labels above headings on sign-in and onboarding.
- Removed emoji from onboarding presets and chips; labels carry the meaning.
- Removed gradient glows behind sign-in and the app shell main area.
- Flattened nested preview cards into a single ruled list on sign-in.
- Added a visible "Sample data" tag on the landing calendar preview.

## Interaction and accessibility

- Preserve routes, calculations, recurrence behavior, persistence, authentication, and saved financial data during visual changes.
- Keep actual and projected balances explicitly labeled. Never rely on color alone to communicate transaction type or status.
- Keep primary controls reachable and comfortable on touch screens (44px minimum); show a clear keyboard focus ring; honor reduced-motion preferences.
- At narrow widths, keep every calendar amount legible without clipping; use the selected-day view for the exact full balance.
- Body and secondary text meet 4.5:1 contrast on their own surface. On the ink story panel, secondary text is tinted warm paper, not gray.
