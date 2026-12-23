# Buhay redesign — Impeccable critique and change log

Source: [pbakaus/impeccable](https://github.com/pbakaus/impeccable). The scanner (`npx impeccable detect src/`) ran on the repo. The command playbooks (critique, typeset, layout, craft-floor) were applied by hand.

## Scanner results

Before: 2 anti-patterns, 9 advisory notes.

| Finding | File | Fix |
|---|---|---|
| `codex-grid-background` two-axis grid on sign-in | `AuthScreen.module.css` | Removed grid and glow layers; plain paper background. |
| `gradient-text` on hero highlight | `LandingPageClean.module.css` | Solid accent color. |
| `side-tab` bar on the calendar date-group header | `Calendar.module.css` | Tinted fill plus full border. |
| `bounce-easing` in tokens and components | `index.css`, `AppShell`, `Calendar`, `Button`, `LiquidTactileCard`, `SwipeableCard`, `Page` | Replaced token values and hard-coded curves with exponential ease-out. |

After: 0 anti-patterns, 0 advisory notes.

## UX critique (Nielsen heuristics, scored before the change)

| Heuristic | Score | Main issue |
|---|---|---|
| Visibility of system status | 3 | Good. Added a visible "Sample data" tag on the landing preview so sample numbers are not read as real. |
| Match with the real world | 3 | Mostly plain. Jargon like "30-day runway" stays, because the product uses it. |
| User control and freedom | 3 | Fine. No change. |
| Consistency and standards | 2 | Landing, sign-in, and app used different greens, radii, and type scales. Unified into one token set. |
| Error prevention | 3 | Fine. No change. |
| Recognition rather than recall | 3 | Fine. No change. |
| Flexibility and efficiency | 2 | Fine for a small app. No change. |
| Aesthetic and minimalist design | 2 | Landing had a large dead gap and no feature text in view. Sign-in had a giant headline with very low contrast body text, nested preview cards, emoji chips, and eyebrow labels above headings. Reworked both screens. |
| Help users recover from errors | 3 | Error text names the problem. No change. |
| Help and documentation | 2 | Guided tour and legal pages exist. No change. |

Total before: 26 / 40. Cognitive load: moderate (eyebrow labels, nested cards, competing green tones).

## Personas checked

- **Jordan (first timer):** The landing promise now says what the app does before showing the calendar. The "Get started" button sits next to the copy.
- **Sam (accessibility):** Body text on the ink story panel is warm paper, not gray. Focus rings and the caret are themed. Headings use balanced wrapping.
- **Casey (mobile):** Landing collapses to one column; the calendar stays readable; the footer and feature row stack. Sign-in drops the story panel and keeps the form full width.

## What changed

- `src/index.css`: new "Daylight ledger" light and dark tokens, Fraunces display face, small corners, smooth easing, themed selection, caret, scrollbars, and focus ring.
- `src/pages/LandingPage.jsx` and `.module.css`: masthead, two-column hero, side-by-side sample calendar with a "Sample data" tag, ruled feature row, single-row footer.
- `src/pages/AuthScreen.jsx` and `.module.css`: split screen with an ink story panel and a paper form. Removed eyebrow labels, emoji, nested cards, and decorative background.
- `src/pages/Onboarding.jsx` and `.module.css`: restyled to the new tokens; removed emoji from presets and the final callout.
- `src/pages/AppShell.module.css`: removed the separate shell palette override, updated sidebar and nav to the ink and paper palette, flattened modal blur, removed the mobile nav blur.
- `DESIGN.md`: rewritten for the new visual world.

## Not changed (guardrails)

Routes, money calculations, recurring and bill identities, Firestore contracts, authentication, and saved data are unchanged. The app shell and signed-in pages could not be rendered in this environment because sign-in requires a real Firebase project; only the landing and sign-in screens were verified visually in a browser.
