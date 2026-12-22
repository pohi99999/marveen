import { describe, it, expect } from 'vitest'
import { detectsModelConsentDialog, detectsPermissionDialog } from '../pane-state.js'

// Two guards of the lower-case hint matchers (card 85aefd1c) that no test pinned: widening either of
// them left the whole suite green.
//   - PERMISSION_AMEND_RX is matched against the live footer region only. Matched against the whole
//     pane, a scrollback line that merely quotes "tab to amend" would raise a permission alert.
//   - MODEL_CONSENT_CONFIRM_RX is "Enter to confirm", not any "confirm". A looser match would let the
//     consent handler type its choice into a dialog that asks for a different key.

const FILLER = Array.from({ length: 12 }, () => '  scrollback filler')

describe('detectsPermissionDialog: the amend hint counts only in the live footer region', () => {
  // No question + "1. Yes" shape and no idle footer: only the amend hint could make this a dialog.
  for (const hint of ['Tab to amend', 'tab to amend']) {
    it(`ignores "${hint}" quoted far above the live region`, () => {
      const pane = [`  The footer of the prompt said: esc to cancel · ${hint}`, ...FILLER].join('\n')
      expect(detectsPermissionDialog(pane)).toBe(false)
    })

    it(`detects "${hint}" at the bottom of the same scrollback`, () => {
      const pane = [...FILLER, ` esc to cancel · ${hint}`, ''].join('\n')
      expect(detectsPermissionDialog(pane)).toBe(true)
    })
  }
})

describe('detectsModelConsentDialog: only the Enter hint confirms', () => {
  const consent = (footer: string) =>
    ['', '  Fable 5 now uses usage credits', '    1. Continue with Fable 5', '  ❯ 2. Switch to Sonnet 5 and continue', `  ${footer}`, ''].join('\n')

  for (const footer of ['space to confirm · esc to cancel', 'press y to confirm · esc to cancel', 'confirm · esc to cancel']) {
    it(`is false for the footer "${footer}"`, () => {
      expect(detectsModelConsentDialog(consent(footer))).toBe(false)
    })
  }

  it('is true for the same dialog with the Enter hint', () => {
    expect(detectsModelConsentDialog(consent('enter to confirm · esc to cancel'))).toBe(true)
  })
})
