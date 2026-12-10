// A fresh start on request (card d81df554): an idle sub-agent writes its handoff
// and comes back as a new session. Only the entry is new, so this drives the REAL
// runner and state machine from POST to resume prompt, with the pane, the
// transcript, the send and the restart mocked (same harness as
// context-guard-turn-quiet-restart.test.ts). Both directions are pinned: an idle
// agent goes through, and everything that has work running is left alone.

import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ROOT = mkdtempSync(join(homedir(), '.cgfresh-test-'))
const STORE = join(ROOT, 'store')
const HANDOFF = join(ROOT, 'agents', 'boni', 'HANDOFF.md')

const T0 = 1_790_000_000_000
const MIN = 60_000

const FOOTER = '  ⏵⏵ bypass permissions on'
const paneWith = (footer: string) => ['  done.', '', '─'.repeat(40), '❯ ', '─'.repeat(40), footer].join('\n')
const IDLE_PANE = paneWith(`${FOOTER} (shift+tab to cycle)`)
const BUSY_PANE = paneWith(`${FOOTER} (shift+tab to cycle) · esc to interrupt`)
const SHELL_PANE = paneWith(`${FOOTER} · 1 shell · ↓ to manage`)

const h = vi.hoisted(() => ({
  cfg: {} as Record<string, unknown>,
  pane: null as string | null,
  // When set, successive captures walk this list (the last one repeats).
  panes: null as (string | null)[] | null,
  runState: 'running',
  sessionExists: true,
  engine: 'claude',
  remote: null as string | null,
  turnAgoMs: null as number | null,
  tail: null as string | null,
  jobs: [] as unknown[],
  panePids: [4242] as number[] | null,
  ready: false,
  sendOutcome: 'sent' as string,
  restartResult: { ok: true } as { ok: boolean; error?: string },
  directives: [] as string[],
  resumes: [] as string[],
  restarts: [] as unknown[],
  toMain: [] as string[],
}))

vi.mock('../config.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  MAIN_AGENT_ID: 'marveen',
  PROJECT_ROOT: ROOT,
}))
vi.mock('../logger.js', () => ({ logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() } }))
vi.mock('../web/context-guard-store.js', async () => {
  const { normalizeContextGuardConfig } = await import('../context-guard.js')
  return { readContextGuardConfig: () => normalizeContextGuardConfig(h.cfg) }
})
vi.mock('../web/agent-process.js', () => ({
  agentRunState: () => h.runState,
  agentSessionName: (n: string) => `agent-${n}`,
  sessionExistsOnHost: () => h.sessionExists,
  restartAgentProcess: async (_n: string, opts: unknown) => { h.restarts.push(opts); return h.restartResult },
  capturePane: () => {
    if (h.panes) return h.panes.length > 1 ? h.panes.shift()! : h.panes[0]!
    return h.pane
  },
  tmuxInvocationFor: (args: string[]) => ({ file: 'tmux', args }),
  isSessionReadyForPrompt: async () => h.ready,
  noteSaturationBannerUntrusted: () => {},
  clearSaturationBannerOverride: () => {},
}))
vi.mock('../web/heavy-job-owner.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sessionPanePids: () => h.panePids,
  agentHeavyJobs: () => h.jobs,
}))
vi.mock('../web/system-directive.js', () => ({
  sendSystemDirective: async (_a: string, _s: string, text: string) => {
    if (h.sendOutcome === 'throw') throw new Error('tmux gone')
    if (h.sendOutcome === 'sent') h.directives.push(text)
    return h.sendOutcome
  },
}))
vi.mock('../web/resume-queue-drain.js', () => ({
  sendResumeWithDrain: async (_a: string, _s: string, text: string) => { h.resumes.push(text); return 'sent' },
}))
vi.mock('../web/channel-monitor.js', () => ({
  hardRestartMarveenChannels: () => { h.restarts.push('MAIN'); return { ok: true } },
  lastMainRespawnAt: () => null,
  MARVEEN_POST_RESPAWN_GRACE_MS: 0,
  markAgentRestartPending: () => {},
}))
vi.mock('../web/stuck-tool-call-watcher.js', () => ({ shouldDeferForRecentRespawn: () => false }))
vi.mock('../web/agent-config.js', () => ({
  listAgentNames: () => ['boni'],
  listAllAgentNames: () => ['boni'],
  agentDir: (n: string) => join(ROOT, 'agents', n),
  readAgentModel: () => null,
  readAgentRemoteHost: () => h.remote,
  readAgentEngineConfig: () => ({ engine: h.engine, codexConfigDir: null }),
  readAgentEngineConfigSafe: () => ({ engine: h.engine, codexConfigDir: null }),
  readAgentWorksourceChannel: () => false,
}))
vi.mock('../web/main-transcript-root.js', () => ({ configDirFor: () => undefined }))
vi.mock('../web/active-model.js', () => ({
  readContextTokensFromProjectDir: () => 236_000,
  readActiveModelFromProjectDir: () => null,
  // Quiet since the handoff was written: never stale.
  readTranscriptMtimeFromProjectDir: () => T0,
  readTranscriptTailFromProjectDir: () => h.tail,
  readLastTurnActivityMs: () => (h.turnAgoMs === null ? null : Date.now() - h.turnAgoMs),
}))
vi.mock('../web/main-agent.js', () => ({ MAIN_CHANNELS_SESSION: 'marveen-channels' }))
vi.mock('../notify.js', () => ({ notifyChannel: async () => {} }))
vi.mock('../db.js', () => ({
  createAgentMessage: (_f: string, _t: string, content: string) => { h.toMain.push(content); return { id: 1 } },
  countRestartQueueState: () => ({ pending: 0, failed: 0 }),
  listKanbanCards: () => [],
  hasOpenInboundQuestion: () => false,
}))

type Runner = typeof import('../web/context-guard-runner.js')
let timers: NodeJS.Timeout[] = []

async function boot(): Promise<Runner> {
  vi.resetModules()
  const runner = await import('../web/context-guard-runner.js')
  timers.push(runner.startContextGuardRunner())
  return runner
}

/** The request samples the pane three times, 1.2 s apart: let the fake clock run. */
async function request(runner: Runner) {
  const p = runner.requestFreshStart('boni')
  p.catch(() => {})
  await vi.advanceTimersByTimeAsync(3_000)
  return p
}

const writeHandoff = () => {
  writeFileSync(HANDOFF, '# HANDOFF\n')
  utimesSync(HANDOFF, new Date(Date.now()), new Date(Date.now()))
}
/** At least one whole sweep interval. */
const sweep = () => vi.advanceTimersByTimeAsync(5 * MIN)

beforeEach(() => {
  rmSync(STORE, { recursive: true, force: true })
  rmSync(join(ROOT, 'agents'), { recursive: true, force: true })
  mkdirSync(STORE, { recursive: true })
  mkdirSync(join(ROOT, 'agents', 'boni'), { recursive: true })
  vi.useFakeTimers()
  vi.setSystemTime(new Date(T0))
  Object.assign(h, {
    cfg: {}, pane: IDLE_PANE, panes: null, runState: 'running', sessionExists: true, engine: 'claude', remote: null,
    turnAgoMs: null, tail: null, jobs: [], panePids: [4242], ready: false, sendOutcome: 'sent',
    restartResult: { ok: true }, directives: [], resumes: [], restarts: [], toMain: [],
  })
})
afterEach(() => {
  for (const t of timers) clearInterval(t)
  timers = []
  vi.clearAllTimers()
  vi.useRealTimers()
})
afterAll(() => { rmSync(ROOT, { recursive: true, force: true }) })

describe('an idle agent goes through, start to finish', () => {
  // {} = the shipped defaults (only the saturation net); the second row has no tier at all.
  it.each([['default tiers', {}], ['every tier off', { saturationRestart: false }]])('%s', async (_l, cfg) => {
    h.cfg = cfg
    const runner = await boot()
    const r = await request(runner)
    expect(r).toMatchObject({ ok: true, contextTokens: 236_000 })
    expect(h.directives).toHaveLength(1)
    expect(h.directives[0]).toContain(HANDOFF)
    expect(h.directives[0]).toContain('~236k token')
    // Inbound mail is held from here, so nothing starts a turn in the old session.
    expect(runner.contextGuardDeliveryHold('boni', Date.now())?.phase).toBe('await-handoff')

    await sweep()
    expect(h.restarts).toEqual([]) // no handoff yet: nothing happens

    writeHandoff()
    h.ready = true
    await sweep()
    expect(h.restarts).toEqual([{ fresh: true, ownsResume: true }])
    await sweep()
    expect(h.resumes).toHaveLength(1)
    expect(h.resumes[0]).toContain(HANDOFF)
    expect(h.restarts).toHaveLength(1)
    expect(existsSync(HANDOFF)).toBe(true)
  })

  it('the owed resume survives a slow boot with every tier off', async () => {
    h.cfg = { saturationRestart: false }
    const runner = await boot()
    await request(runner)
    writeHandoff()
    await sweep()
    expect(h.restarts).toHaveLength(1)
    await sweep()
    expect(h.resumes).toHaveLength(0)
    h.ready = true
    await sweep()
    expect(h.resumes).toHaveLength(1)
  })
})

describe('refused: nothing is sent, nothing is restarted, no sequence is left behind', () => {
  const cases: [string, string, () => void][] = [
    ['a running turn', 'busy', () => { h.pane = BUSY_PANE }],
    ['a turn that shows only in the second sample', 'busy', () => { h.panes = [IDLE_PANE, IDLE_PANE, BUSY_PANE, IDLE_PANE] }],
    ['a turn that starts after the samples', 'busy', () => { h.panes = [IDLE_PANE, IDLE_PANE, IDLE_PANE, IDLE_PANE, BUSY_PANE] }],
    ['a background shell', 'background-work', () => { h.pane = SHELL_PANE }],
    // Reads idle, but this footer has no place for a shell count.
    ['a footer that cannot tell', 'background-work', () => { h.pane = '› \n\n  81% context left' }],
    ['a gated heavy job', 'background-work', () => { h.jobs = [{ pid: 9, label: 'x', state: 'running', start: '1' }] }],
    ['unmeasurable heavy jobs', 'background-work', () => { h.panePids = null }],
    ['the gap between two tool calls', 'turn-active', () => { h.turnAgoMs = 1_000 }],
    ['an unreadable pane', 'no-pane', () => { h.pane = null }],
    ['a stopped agent', 'not-running', () => { h.runState = 'stopped' }],
    ['a session that is gone', 'not-running', () => { h.sessionExists = false }],
    ['another engine', 'unsupported-engine', () => { h.engine = 'codex' }],
    ['a remote agent', 'remote-agent', () => { h.remote = 'host' }],
    ['a frozen fleet', 'fleet-frozen', () => { writeFileSync(join(STORE, 'fleet-freeze.json'), '{}') }],
    ['a pane that did not take the request', 'not-delivered', () => { h.sendOutcome = 'aborted-busy' }],
  ]
  it.each(cases)('%s -> %s', async (_label, reason, arrange) => {
    const runner = await boot()
    arrange()
    expect(await request(runner)).toEqual({ ok: false, reason })
    expect(h.directives).toEqual([])
    expect(runner.getHardGuardPhase('boni')).toBe('idle')
    writeHandoff()
    await sweep()
    expect(h.restarts).toEqual([])
  })

  it('the main agent, however idle it is', async () => {
    const runner = await boot()
    expect(await runner.requestFreshStart('marveen')).toEqual({ ok: false, reason: 'main-agent' })
    expect(h.directives).toEqual([])
    expect(h.restarts).toEqual([])
  })

  it('a usage-limited session', async () => {
    const { usageLimitVerdict, usageLimitEvidenceFromTranscript } = await import('../context-guard.js')
    h.tail = JSON.stringify({
      type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', timestamp: new Date(T0 - MIN).toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text: "You've hit your session limit · resets 11pm (Europe/Budapest)" }] },
    })
    // The fixture must really read as limited, or the case proves nothing.
    expect(usageLimitVerdict(usageLimitEvidenceFromTranscript(h.tail), T0, null).limited).toBe(true)
    const runner = await boot()
    expect(await request(runner)).toEqual({ ok: false, reason: 'usage-limited' })
  })

  it('a second request while one is under way', async () => {
    const runner = await boot()
    expect((await request(runner)).ok).toBe(true)
    expect(await request(runner)).toEqual({ ok: false, reason: 'guard-active' })
    expect(h.directives).toHaveLength(1)
  })

  it('two requests at once: one goes, one is refused', async () => {
    const runner = await boot()
    const both = Promise.all([runner.requestFreshStart('boni'), runner.requestFreshStart('boni')])
    await vi.advanceTimersByTimeAsync(3_000)
    expect((await both).map((r) => r.ok).sort()).toEqual([false, true])
    expect(h.directives).toHaveLength(1)
  })

  it('a restart already in flight', async () => {
    const runner = await boot()
    const lock = await import('../web/restart-lock.js')
    lock.beginRestart('boni')
    expect(await request(runner)).toEqual({ ok: false, reason: 'restart-in-flight' })
    lock.endRestart('boni')
  })

  it('a send that throws leaves no sequence behind', async () => {
    h.sendOutcome = 'throw'
    const runner = await boot()
    await expect(request(runner)).rejects.toThrow('tmux gone')
    expect(runner.getHardGuardPhase('boni')).toBe('idle')
  })
})

describe('work that starts after the request is never cut', () => {
  it.each([
    ['a background shell', () => { h.pane = SHELL_PANE }],
    ['a gated heavy job', () => { h.jobs = [{ pid: 9, label: 'x', state: 'running', start: '1' }] }],
    ['a long turn', () => { h.pane = BUSY_PANE }],
  ])('%s: held, then given up at the deadline, and the main agent is told', async (_l, start) => {
    const runner = await boot()
    await request(runner)
    writeHandoff()
    start()
    await sweep()
    await sweep()
    expect(h.restarts).toEqual([])
    expect(runner.getHardGuardPhase('boni')).toBe('await-handoff')
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(h.restarts).toEqual([])
    expect(runner.getHardGuardPhase('boni')).toBe('idle')
    expect(h.toMain).toHaveLength(1)
    expect(h.toMain[0]).toContain('ELMARADT')
  })

  it('the shell finishes before the deadline: the fresh start follows (held, not lost)', async () => {
    const runner = await boot()
    await request(runner)
    writeHandoff()
    h.pane = SHELL_PANE
    await sweep()
    expect(h.restarts).toEqual([])
    h.pane = IDLE_PANE
    h.ready = true
    await sweep()
    expect(h.restarts).toHaveLength(1)
  })

  it('no handoff by the deadline: the session is kept, not forced like a tier would', async () => {
    const runner = await boot()
    await request(runner)
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(h.restarts).toEqual([])
    expect(runner.getHardGuardPhase('boni')).toBe('idle')
    expect(h.toMain.join()).toContain('no handoff written')
  })

  it('an agent stopped from outside: no restart, and the notice does not claim the session is still there', async () => {
    const runner = await boot()
    await request(runner)
    h.runState = 'stopped'
    await sweep()
    expect(h.restarts).toEqual([])
    expect(h.toMain).toHaveLength(1)
    expect(h.toMain[0]).toContain('stopped externally')
    expect(h.toMain[0]).not.toContain('left as it is')
  })

  it('a restart that fails is reported at once and can be asked for again', async () => {
    const runner = await boot()
    await request(runner)
    h.restartResult = { ok: false, error: 'boom' }
    writeHandoff()
    await sweep()
    expect(h.restarts).toHaveLength(1)
    expect(h.toMain.join()).toContain('boom')
    expect(h.resumes).toEqual([])
    expect((await request(runner)).ok).toBe(true)
  })
})
