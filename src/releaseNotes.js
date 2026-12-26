// Short, user-facing notes for the "What's New in Buhay" modal.
// Put the newest release first. Each release needs a unique id and a short list of lines.
export const RELEASE_NOTES = [
  {
    id: '2026-12-26-ledger-redesign',
    notes: [
      'The landing page now focuses on today’s balance and upcoming money.',
      'Mobile onboarding fits the screen at narrow widths.',
      'Bill statuses now distinguish due, paid, and auto-deduct scheduled.',
      'Privacy mode now masks balances inside transfer forms.',
      'Payment and financial statement dialogs open in the visible viewport.',
    ],
  },
  {
    id: '2026-12-23-goalsave',
    notes: [
      'Savings goals now work like separate money pockets.',
      'Move money from an account into a goal, or move it back out.',
      'Transfer in and out moves real money. Your net worth stays the same.',
      'Goal transfers show in History. Delete a goal transfer to undo it.',
      'Balance editing is easier on iPhone.',
    ],
  },
]

export const LATEST_RELEASE = RELEASE_NOTES[0] ?? null
