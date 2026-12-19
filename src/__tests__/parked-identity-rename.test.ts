import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// RENAMEPARK1219. Measured 2026-12-19: after a host reboot macOS held every
// claude start behind its approval prompt for 7 hours. The dashboard typed the
// identity `/rename <name>` + Enter into the bare terminals, and when the TUIs
// came up the line was parked in 11 input boxes. Its registry record (10 min)
// had expired, so the watcher held all of them as possible human drafts.
//
// The scripted terminal below does what was reproduced on 2.1.352 in a separate
// tmux server: text + Enter typed before the TUI is drawn ends up in the input
// box, not submitted; one Enter after that submits it.

const h = vi.hoisted(() => ({
  // 'bare' -> no TUI drawn yet, 'prompt' -> the TUI is up, 'gone' -> no session
  state: 'bare' as 'bare' | 'prompt' | 'gone',
  box: '',
  submitted: [] as string[],
  keys: [] as { state: string; args: string[] }[],
}))

vi.mock('node:child_process', async (orig) => {
  const { execFileFromSync } = await import('./helpers/exec-file-from-sync.js')
  const SEP = '─'.repeat(100)
  const mocked = {
    ...(await orig() as object),
    execFileSync: vi.fn((_file: string, args?: string[]) => {
      if (!Array.isArray(args)) return ''
      if (h.state === 'gone') throw new Error("can't find session")
      if (args.includes('capture-pane')) {
        if (h.state === 'bare') return `${h.box}\n\n`
        return [' Claude Code v2.1.352', SEP, `❯ ${h.box}`, SEP, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'].join('\n')
      }
      if (args.includes('send-keys')) {
        const typed = args.slice(args.indexOf('-t') + 2)
        h.keys.push({ state: h.state, args: typed })
        for (const k of typed) {
          if (k === '-l' || k === '--') continue
          if (k === 'Enter') {
            if (h.state === 'prompt' && h.box !== '') { h.submitted.push(h.box); h.box = '' }
          } else if (/^(C-[a-z]|Escape|BSpace|End|Home|Up|Down)$/.test(k)) {
            if (h.state === 'prompt') h.box = ''
          } else h.box += k
        }
      }
      return ''
    }),
  }
  return { ...mocked, execFile: execFileFromSync(mocked.execFileSync) }
})
vi.mock('../logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() } }))
vi.mock('../notify.js', () => ({ alertIsRedirected: () => false, notifyChannel: vi.fn(async () => {}), notifyTelegram: vi.fn(async () => {}) }))

import { BOT_NAME } from '../config.js'
import { LATE_PROMPT_WATCH_MS, paneRefusesIdentityCommand, scheduleIdentitySetup } from '../web/agent-process.js'
import { recoverStuckInputForSession } from '../web/channel-monitor.js'
import { _resetInjectedPromptsForTest, recordInjectedPrompt } from '../web/injected-prompt-registry.js'
import { MAIN_CHANNELS_SESSION } from '../web/main-agent.js'
import { ownParkedText } from '../web/own-parked-input.js'
import { __resetSessionSendLocks } from '../web/session-send-lock.js'

// No such agent directory: the display name falls back to the title-cased id.
const SESSION = 'agent-parktest'
const OWN = '/rename Parktest'
const HOUR = 60 * 60 * 1000
const THRESHOLDS = { confirmMs: 1000, dedupMs: 1000, maxAttempts: 5 }

const renames = () => h.keys.filter(k => k.args.some(a => a.startsWith('/rename')))

beforeEach(() => {
  vi.useFakeTimers()
  h.state = 'bare'
  h.box = ''
  h.submitted.length = 0
  h.keys.length = 0
  _resetInjectedPromptsForTest()
  __resetSessionSendLocks()
})
afterEach(() => { vi.useRealTimers() })

describe('the identity /rename waits for a drawn prompt', () => {
  it('types nothing into a bare terminal, and names the session once the prompt is there hours later', async () => {
    void scheduleIdentitySetup(SESSION, 'Parktest')
    await vi.advanceTimersByTimeAsync(7 * HOUR)
    expect(h.keys).toEqual([])

    h.state = 'prompt'
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(renames()).toHaveLength(1)
    expect(h.submitted).toEqual([OWN])
    expect(h.box).toBe('')
  })

  it('a normal start is named as before', async () => {
    void scheduleIdentitySetup(SESSION, 'Parktest')
    h.state = 'prompt'
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.submitted).toEqual([OWN])
  })

  it('a second start takes over the waiting: one /rename, not two', async () => {
    void scheduleIdentitySetup(SESSION, 'Parktest')
    await vi.advanceTimersByTimeAsync(HOUR)
    void scheduleIdentitySetup(SESSION, 'Parktest')
    await vi.advanceTimersByTimeAsync(HOUR)
    h.state = 'prompt'
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(renames()).toHaveLength(1)
  })

  it('stops when the session is gone, and at the end of the long watch', async () => {
    void scheduleIdentitySetup(SESSION, 'Parktest')
    await vi.advanceTimersByTimeAsync(HOUR)
    h.state = 'gone'
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(vi.getTimerCount()).toBe(0)

    h.state = 'bare'
    void scheduleIdentitySetup(SESSION, 'Parktest')
    await vi.advanceTimersByTimeAsync(LATE_PROMPT_WATCH_MS + HOUR)
    expect(vi.getTimerCount()).toBe(0)
    expect(h.keys).toEqual([])
  })

  it('the last look before typing refuses a pane with no Claude Code surface', () => {
    expect(paneRefusesIdentityCommand('\n\n')).toBe(true)
    expect(paneRefusesIdentityCommand('zsh: command not found: claude\n% ')).toBe(true)
  })
})

async function watch(session: string, allowPlainReinject = true, ticks = 6): Promise<void> {
  let state = { parkedSig: null, firstSeenAt: null, lastRecoverAt: null, attempts: 0 } as Awaited<ReturnType<typeof recoverStuckInputForSession>>
  for (let i = 0; i < ticks; i++) {
    const run = recoverStuckInputForSession(session, state, THRESHOLDS, allowPlainReinject)
    await vi.advanceTimersByTimeAsync(15_000)
    state = await run
  }
}

describe('the watcher submits our own parked /rename after its record is gone', () => {
  it('sub-agent: record expired 7 hours ago -> submitted', async () => {
    recordInjectedPrompt(SESSION, OWN, Date.now() - 7 * HOUR)
    h.state = 'prompt'; h.box = OWN
    await watch(SESSION)
    expect(h.submitted).toEqual([OWN])
    expect(h.box).toBe('')
  })

  it('sub-agent: no record at all (the dashboard was restarted) -> submitted', async () => {
    h.state = 'prompt'; h.box = OWN
    await watch(SESSION)
    expect(h.submitted).toEqual([OWN])
  })

  it('main session: its own boot /rename -> submitted', async () => {
    h.state = 'prompt'; h.box = `/rename ${BOT_NAME}`
    await watch(MAIN_CHANNELS_SESSION, false)
    expect(h.submitted).toEqual([`/rename ${BOT_NAME}`])
  })

  // The other direction: nothing is sent, nothing is deleted.
  it.each([
    ['a half-written sentence', 'kérlek nézd meg a holnapi'],
    ['a /rename to another name', '/rename Valaki'],
    ['our /rename with more text after it', `${OWN} es a holnapi lista`],
    ['a shorter piece of our /rename', '/rename Park'],
    ['our name with a space in it', '/rename Park test'],
    ['our /rename without its space', '/renameParktest'],
    ['another slash command', '/clear'],
    ['our /rename quoted in a sentence', `ird be hogy ${OWN}`],
  ])('%s stays untouched', async (_label, text) => {
    for (const session of [SESSION, MAIN_CHANNELS_SESSION]) {
      h.state = 'prompt'; h.box = text
      await watch(session, session === SESSION)
      expect(h.keys, session).toEqual([])
      expect(h.submitted, session).toEqual([])
      expect(h.box, session).toBe(text)
    }
  })

  it("another agent's /rename is not ours", () => {
    expect(ownParkedText('agent-other', OWN)).toBeNull()
    expect(ownParkedText(MAIN_CHANNELS_SESSION, OWN)).toBeNull()
    expect(ownParkedText('some-session', OWN)).toBeNull()
  })

  it('a live record of another prompt does not hide the identity match, and the text returned is the parked one', () => {
    recordInjectedPrompt(SESSION, 'a later machine prompt that is long enough to be a record')
    expect(ownParkedText(SESSION, OWN)).toBe(OWN)
  })
})
