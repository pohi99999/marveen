import { describe, it, expect } from 'vitest'
import { detectsBlockingMenu, detectsModelConsentDialog, detectsPermissionDialog } from '../pane-state.js'

// Claude Code 2.1.341 lower-cased the key hints in its dialogs ("enter to confirm"; the release
// note says to update scripts that look for the old text), and the releases before it, which the
// fleet still runs (2.1.336), show them capitalised. Both spellings must be recognised:
//   - MODEL_CONSENT_CONFIRM_RX ("Enter to confirm") gates detectsModelConsentDialog. Missing it
//     lets the generic stuck-menu recovery answer the model-switch dialog with a blind keystroke
//     (FABLEFALL1: choice "cancelled", session continues on the fallback model).
//   - PERMISSION_AMEND_RX ("Tab to amend") gates detectsPermissionDialog. Missing it on a prompt
//     without a numbered "1. Yes" lets the monitor Escape it, which is a silent NO (PERMDENY905).
// Card 85aefd1c (Zeph 12-10/11/12 on the card).

const CONSENT_BODY = [
  '  Fable 5 now uses usage credits',
  '  Fable 5 runs on usage credits, purchased separately from your plan.',
  '    1. Continue with Fable 5',
  '  ❯ 2. Switch to Sonnet 5 and continue',
]
const consent = (footer: string) => ['', ...CONSENT_BODY, `  ${footer}`, ''].join('\n')

// The permission prompt whose only machine-readable marker is the footer: the options are not
// numbered ("❯ Yes, ..."), so the question + "1. Yes" shape does not apply.
const PERMISSION_BODY = [
  '────────────────────────────────────────────────────────────────',
  ' Edit file · from the general-purpose agent',
  '',
  '   │ ~/.claude/skills/deploy/SKILL.md',
  '',
  ' Do you want to make this edit?',
  ' ❯ Yes, allow this edit',
  '   Yes, and allow edits to this file for this session',
  '   No, tell Claude what to do differently',
  '',
]
const permission = (footer: string | null) => [...PERMISSION_BODY, ...(footer === null ? [] : [` ${footer}`]), ''].join('\n')

describe('detectsModelConsentDialog: both spellings of the confirm hint', () => {
  it('detects the capitalised hint (Claude Code up to 2.1.340)', () => {
    expect(detectsModelConsentDialog(consent('Enter to confirm · Esc to cancel'))).toBe(true)
  })

  it('detects the lower-case hint (Claude Code 2.1.341 and later)', () => {
    expect(detectsModelConsentDialog(consent('enter to confirm · esc to cancel'))).toBe(true)
  })

  it('the lower-case dialog is still a stuck menu for the generic detector, so the consent probe must come first', () => {
    expect(detectsBlockingMenu(consent('enter to confirm · esc to cancel'))).toBe(true)
  })

  it('still ignores the lower-case hint quoted above a live idle prompt', () => {
    const pane = [
      '  Message says: "Fable 5 now uses usage credits ... 1. Continue with Fable 5 ... enter to confirm"',
      '❯',
      '  ⏵⏵ bypass permissions on (shift+tab to cycle)',
      '',
    ].join('\n')
    expect(detectsModelConsentDialog(pane)).toBe(false)
  })

  it('still ignores the lower-case hint on a busy pane', () => {
    const pane = ['  Fable 5 now uses usage credits', '    1. Continue with Fable 5', '  enter to confirm', '  esc to interrupt', ''].join('\n')
    expect(detectsModelConsentDialog(pane)).toBe(false)
  })

  it('still requires the hint in the live footer region, in either spelling', () => {
    for (const hint of ['Enter to confirm', 'enter to confirm']) {
      const lines = [...CONSENT_BODY, `  ${hint}`, ...Array.from({ length: 12 }, () => '  scrollback filler')]
      expect(detectsModelConsentDialog(lines.join('\n'))).toBe(false)
    }
  })

  it('still requires the continue option and the title, in either spelling', () => {
    for (const hint of ['Enter to confirm · Esc to cancel', 'enter to confirm · esc to cancel']) {
      expect(detectsModelConsentDialog(['', '  Fable 5 now uses usage credits', `  ${hint}`, ''].join('\n'))).toBe(false)
      expect(detectsModelConsentDialog(['', '    1. Continue with Fable 5', `  ${hint}`, ''].join('\n'))).toBe(false)
    }
  })

  it('is false when the footer carries a different hint', () => {
    expect(detectsModelConsentDialog(consent('esc to cancel'))).toBe(false)
  })
})

describe('detectsPermissionDialog: both spellings of the amend hint', () => {
  it('detects the capitalised footer (Claude Code up to 2.1.340)', () => {
    expect(detectsPermissionDialog(permission('Esc to cancel · Tab to amend'))).toBe(true)
  })

  it('detects the lower-case footer (Claude Code 2.1.341 and later)', () => {
    expect(detectsPermissionDialog(permission('esc to cancel · tab to amend'))).toBe(true)
  })

  it('without the amend hint this shape is not recognised (the hint is what the probe keys on)', () => {
    expect(detectsPermissionDialog(permission(null))).toBe(false)
    expect(detectsPermissionDialog(permission('esc to cancel'))).toBe(false)
  })

  it('does not match a longer word that merely starts with the hint', () => {
    expect(detectsPermissionDialog(permission('esc to cancel · tab to amendments'))).toBe(false)
  })

  it('still ignores the lower-case footer quoted above a live idle prompt', () => {
    const pane = [...PERMISSION_BODY, ' esc to cancel · tab to amend', '❯', '  ⏵⏵ bypass permissions on (shift+tab to cycle)', ''].join('\n')
    expect(detectsPermissionDialog(pane)).toBe(false)
  })

  it('still ignores the lower-case footer on a busy pane', () => {
    const pane = [...PERMISSION_BODY, ' esc to cancel · tab to amend', '  esc to interrupt', ''].join('\n')
    expect(detectsPermissionDialog(pane)).toBe(false)
  })

  it('still detects the numbered prompt in either spelling (the question + "1. Yes" branch)', () => {
    for (const footer of ['Esc to cancel · Tab to amend', 'esc to cancel · tab to amend']) {
      const pane = [' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ` ${footer}`, ''].join('\n')
      expect(detectsPermissionDialog(pane)).toBe(true)
    }
  })
})
