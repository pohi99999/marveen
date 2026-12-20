// A fresh start after one agent's evening task (FRESHAFTERTASK1220, card d81df554).
// The checks run through the REAL requestFreshStart and a real database: only the
// pane, the transcript and the send are stand-ins (same harness as
// context-guard-fresh-start-request.test.ts). Both directions are pinned: an idle
// agent over the threshold gets its handoff request, everything else is left alone.
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ROOT = mkdtempSync(join(homedir(), '.fsat-test-'))
const STORE = join(ROOT, 'store')
const CONFIG = join(STORE, 'fresh-start-after-task.json')
const LOG = join(STORE, 'fresh-start-after-task.jsonl')
const SEC = 1_000
const MIN = 60 * SEC

const FOOTER = '  ⏵⏵ bypass permissions on'
const paneWith = (footer: string) => ['  done.', '', '─'.repeat(40), '❯ ', '─'.repeat(40), footer].join('\n')
const IDLE_PANE = paneWith(`${FOOTER} (shift+tab to cycle)`)
const BUSY_PANE = paneWith(`${FOOTER} (shift+tab to cycle) · esc to interrupt`)
const SHELL_PANE = paneWith(`${FOOTER} · 1 shell · ↓ to manage`)

const h = vi.hoisted(() => ({
  pane: null as string | null,
  tokens: null as number | null,
  runs: [] as Record<string, unknown>[],
  pending: [] as string[],
  jobs: [] as unknown[],
  sendOutcome: 'sent' as string,
  directives: [] as string[],
  asked: [] as string[],
  warns: [] as unknown[],
}))

vi.mock('../config.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  MAIN_AGENT_ID: 'marveen',
  PROJECT_ROOT: ROOT,
  STORE_DIR: STORE,
}))
vi.mock('../logger.js', () => ({
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: (...a: unknown[]) => { h.warns.push(a) } },
}))
vi.mock('../web/context-guard-store.js', async () => {
  const { normalizeContextGuardConfig } = await import('../context-guard.js')
  return { readContextGuardConfig: () => normalizeContextGuardConfig({}) }
})
vi.mock('../web/agent-process.js', () => ({
  agentRunState: () => 'running',
  agentSessionName: (n: string) => `agent-${n}`,
  sessionExistsOnHost: () => true,
  restartAgentProcess: async () => ({ ok: true }),
  capturePane: () => h.pane,
  tmuxInvocationFor: (args: string[]) => ({ file: 'tmux', args }),
  isSessionReadyForPrompt: async () => false,
  noteSaturationBannerUntrusted: () => {},
  clearSaturationBannerOverride: () => {},
}))
vi.mock('../web/heavy-job-owner.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sessionPanePids: () => [4242],
  agentHeavyJobs: () => h.jobs,
}))
vi.mock('../web/system-directive.js', () => ({
  sendSystemDirective: async (agent: string, _s: string, text: string) => {
    h.asked.push(agent)
    if (h.sendOutcome === 'throw') throw new Error('tmux gone')
    if (h.sendOutcome === 'sent') h.directives.push(text)
    return h.sendOutcome
  },
}))
vi.mock('../web/resume-queue-drain.js', () => ({ sendResumeWithDrain: async () => 'sent' }))
vi.mock('../web/channel-monitor.js', () => ({
  hardRestartMarveenChannels: () => ({ ok: true }),
  lastMainRespawnAt: () => null,
  MARVEEN_POST_RESPAWN_GRACE_MS: 0,
  markAgentRestartPending: () => {},
}))
vi.mock('../web/stuck-tool-call-watcher.js', () => ({ shouldDeferForRecentRespawn: () => false }))
vi.mock('../web/agent-config.js', () => ({
  listAgentNames: () => ['boni', 'dani'],
  listAllAgentNames: () => ['boni', 'dani'],
  agentDir: (n: string) => join(ROOT, 'agents', n),
  readAgentModel: () => null,
  readAgentRemoteHost: () => null,
  readAgentEngineConfig: () => ({ engine: 'claude', codexConfigDir: null }),
  readAgentEngineConfigSafe: () => ({ engine: 'claude', codexConfigDir: null }),
  readAgentWorksourceChannel: () => false,
}))
vi.mock('../web/main-transcript-root.js', () => ({ configDirFor: () => undefined }))
vi.mock('../web/active-model.js', () => ({
  readContextTokensFromProjectDir: () => h.tokens,
  readActiveModelFromProjectDir: () => null,
  readTranscriptMtimeFromProjectDir: () => Date.now(),
  readTranscriptTailFromProjectDir: () => null,
  readLastTurnActivityMs: () => null,
}))
vi.mock('../web/main-agent.js', () => ({ MAIN_CHANNELS_SESSION: 'marveen-channels' }))
vi.mock('../notify.js', () => ({ notifyChannel: async () => {} }))

// Local time on purpose: the slot is a wall-clock time.
const SLOT = new Date(2026, 11, 21, 20, 45, 0).getTime()
const ENDED = SLOT + 15 * SEC
const ON = { enabled: true, agent: 'boni', task: 'evening', time: '20:45', minContextTokens: 150_000 }

const configure = (c: unknown) => writeFileSync(CONFIG, typeof c === 'string' ? c : JSON.stringify(c))
const run = (over: Record<string, unknown> = {}) => ({
  name: 'evening', agent: 'boni', ts: SLOT + 2 * SEC, status: 'fired', completed_at: ENDED, outcome: 'done', ...over,
})
const decisions = () => (existsSync(LOG) ? readFileSync(LOG, 'utf-8').trim().split('\n').map(l => JSON.parse(l)) : [])
const brief = () => decisions().map(d => `${d.decision}:${d.reason}`)

type Mod = typeof import('../web/fresh-start-after-task.js')
let m: Mod
let db: typeof import('../db.js')

/** The module as a starting dashboard sees it. The database is in memory, so it is filled again. */
async function boot(): Promise<void> {
  vi.resetModules()
  db = await import('../db.js')
  db.initDatabase(':memory:')
  m = await import('../web/fresh-start-after-task.js')
}

function fillDatabase(): void {
  const d = db.getDb()
  d.exec('DELETE FROM task_runs; DELETE FROM agent_messages')
  for (const r of h.runs) {
    d.prepare('INSERT INTO task_runs (name, agent, ts, status, completed_at, outcome) VALUES (@name, @agent, @ts, @status, @completed_at, @outcome)').run(r)
  }
  for (const to of h.pending) db.createAgentMessage('marveen', to, 'a question')
}

/** One round at the given moment. The request samples the pane for a few seconds: let the fake clock run. */
async function at(when: number): Promise<void> {
  vi.setSystemTime(new Date(when))
  fillDatabase()
  const p = m.checkFreshStartAfterTask(when)
  p.catch(() => {})
  await vi.advanceTimersByTimeAsync(4 * SEC)
  return p
}

beforeEach(async () => {
  rmSync(STORE, { recursive: true, force: true })
  mkdirSync(STORE, { recursive: true })
  mkdirSync(join(ROOT, 'agents', 'boni'), { recursive: true })
  vi.useFakeTimers()
  Object.assign(h, {
    pane: IDLE_PANE, tokens: 180_000, runs: [run()], pending: [], jobs: [], sendOutcome: 'sent', directives: [], asked: [], warns: [],
  })
  configure(ON)
  await boot()
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })
afterAll(() => { rmSync(ROOT, { recursive: true, force: true }) })

describe('starts: idle, over the threshold, after the evening task', () => {
  it('asks that agent for the handoff once, and logs why and how large the context was', async () => {
    await at(ENDED + 3 * MIN)
    expect(h.asked).toEqual(['boni'])
    expect(h.directives[0]).toContain('HANDOFF.md')
    expect(decisions()).toEqual([
      expect.objectContaining({ day: '2026-12-21', agent: 'boni', task: 'evening', decision: 'starting', reason: 'all-conditions-met', contextTokens: 180_000, minContextTokens: 150_000 }),
      expect.objectContaining({ decision: 'started', reason: 'handoff-requested', contextTokens: 180_000 }),
    ])
  })

  it('once a day: not again in the next rounds, nor after a dashboard restart, but the next day yes', async () => {
    await at(ENDED + 3 * MIN)
    await at(ENDED + 4 * MIN)
    await boot()
    await at(ENDED + 5 * MIN)
    expect(h.asked).toHaveLength(1)

    const next = new Date(2026, 11, 22, 20, 45, 0).getTime()
    h.runs = [run({ ts: next + SEC, completed_at: next + 15 * SEC }), run()]
    await at(next + 4 * MIN)
    expect(h.asked).toHaveLength(2)
    expect(decisions().at(-1)).toMatchObject({ day: '2026-12-22', decision: 'started' })
  })

  it('the config names another agent the same day: that one has not been decided yet', async () => {
    h.tokens = 100_000
    await at(ENDED + 3 * MIN)
    h.tokens = 180_000
    configure({ ...ON, agent: 'dani' })
    h.runs = [run({ agent: 'dani' })]
    await at(ENDED + 4 * MIN)
    expect(h.asked).toEqual(['dani'])
  })

  it('a second run after the slot: the newest one decides', async () => {
    h.runs = [run(), run({ ts: ENDED + MIN, completed_at: null, outcome: null })]
    await at(ENDED + 4 * MIN)
    expect(decisions()).toEqual([])
    h.runs = [run(), run({ ts: ENDED + MIN, completed_at: ENDED + 2 * MIN })]
    await at(ENDED + 5 * MIN)
    expect(h.asked).toEqual(['boni'])
  })

  it('a late run counts too', async () => {
    const late = SLOT + 30 * MIN
    h.runs = [run({ status: 'fired_late', ts: late, completed_at: late + 20 * SEC })]
    await at(late + 4 * MIN)
    expect(h.asked).toEqual(['boni'])
  })
})

describe('does not start: the day is skipped, with the reason, and is not tried again', () => {
  const cases: [string, string, () => void][] = [
    ['under the threshold', 'below-threshold', () => { h.tokens = 149_999 }],
    ['exactly on the threshold', 'below-threshold', () => { h.tokens = 150_000 }],
    ['a context that cannot be measured', 'context-unknown', () => { h.tokens = null }],
    ['a running turn', 'busy', () => { h.pane = BUSY_PANE }],
    ['a background shell', 'background-work', () => { h.pane = SHELL_PANE }],
    ['a gated heavy job', 'background-work', () => { h.jobs = [{ pid: 9, label: 'x', state: 'running', start: '1' }] }],
    ['a pane that cannot be read', 'no-pane', () => { h.pane = null }],
    ['a pending message', 'pending-messages', () => { h.pending = ['boni'] }],
    ['a request that did not go out', 'not-delivered', () => { h.sendOutcome = 'aborted-busy' }],
    ['a task that did not end well', 'task-unauth', () => { h.runs = [run({ outcome: 'unauth' })] }],
    ['a task the dashboard lost track of', 'task-interrupted', () => { h.runs = [run({ outcome: 'interrupted', completed_at: SLOT + 2 * SEC })] }],
  ]
  it.each(cases)('%s -> %s', async (_l, reason, arrange) => {
    arrange()
    await at(ENDED + 3 * MIN)
    expect(h.directives).toEqual([])
    expect(brief().at(-1)).toBe(`skipped:${reason}`)
    expect(decisions().at(-1).contextTokens).toBe(h.tokens)

    // Everything is fine a minute later: the day stays skipped.
    Object.assign(h, { pane: IDLE_PANE, tokens: 180_000, runs: [run()], pending: [], jobs: [], sendOutcome: 'sent' })
    const before = decisions().length
    await at(ENDED + 5 * MIN)
    expect(h.directives).toEqual([])
    expect(decisions()).toHaveLength(before)
  })

  it('another agent\'s pending message is no obstacle', async () => {
    h.pending = ['dani']
    await at(ENDED + 3 * MIN)
    expect(h.asked).toEqual(['boni'])
  })

  it('the main agent is refused', async () => {
    configure({ ...ON, agent: 'marveen' })
    h.runs = [run({ agent: 'marveen' })]
    await at(ENDED + 3 * MIN)
    expect(h.asked).toEqual([])
    expect(brief().at(-1)).toBe('skipped:main-agent')
  })

  it('the dashboard came back too late: the cache may be gone', async () => {
    await at(ENDED + 46 * MIN)
    expect(h.asked).toEqual([])
    expect(brief()).toEqual(['skipped:too-late'])
  })

  it.each([
    ['has not run', 'task-did-not-run', []],
    ['was only skipped', 'task-did-not-run', [run({ status: 'skipped', outcome: null })]],
    ['ran for another agent', 'task-did-not-run', [run({ agent: 'dani' })]],
    ['ran only before the slot', 'task-did-not-run', [run({ ts: SLOT - 8 * 60 * MIN, completed_at: SLOT - 8 * 60 * MIN + 15 * SEC })]],
    ['is still running', 'task-not-finished', [run({ completed_at: null, outcome: null })]],
  ])('the task %s: waits an hour, then skips', async (_l, reason, runs) => {
    h.runs = runs
    await at(SLOT + 59 * MIN)
    expect(decisions()).toEqual([])
    await at(SLOT + 61 * MIN)
    expect(h.asked).toEqual([])
    expect(brief()).toEqual([`skipped:${reason}`])
  })

  it('a request that throws is logged, and the day is over', async () => {
    h.sendOutcome = 'throw'
    await expect(at(ENDED + 3 * MIN)).rejects.toThrow('tmux gone')
    expect(brief()).toEqual(['starting:all-conditions-met', 'skipped:request-failed'])
    h.sendOutcome = 'sent'
    await at(ENDED + 5 * MIN)
    expect(h.directives).toEqual([])
  })

  // Readable but not writable, so the round gets as far as the write.
  it.each([
    ['the file is read-only', LOG, 0o444],
    ['there is no file yet and the directory is read-only', STORE, 0o555],
  ])('a log that cannot be written (%s): nothing starts', async (_l, path, mode) => {
    if (path === LOG) writeFileSync(LOG, '')
    chmodSync(path, mode)
    try {
      await expect(at(ENDED + 3 * MIN)).rejects.toThrow(/EACCES/)
    } finally {
      chmodSync(path, 0o755)
    }
    expect(h.asked).toEqual([])
  })

  it('a log that cannot be read: nothing starts', async () => {
    mkdirSync(LOG) // a directory in its place
    await expect(at(ENDED + 3 * MIN)).rejects.toThrow(/EISDIR/)
    expect(h.asked).toEqual([])
  })
})

describe('waits without deciding', () => {
  it.each([
    ['before the slot', SLOT - MIN],
    ['right after the task, while the agent may still be closing', ENDED + 2 * MIN],
  ])('%s', async (_l, when) => {
    await at(when)
    expect(h.asked).toEqual([])
    expect(decisions()).toEqual([])
  })
})

describe('off by default', () => {
  it.each([
    ['no file', null],
    ['an empty object', {}],
    ['enabled false', { ...ON, enabled: false }],
    ['enabled as text', { ...ON, enabled: 'true' }],
  ])('%s: nothing happens and nothing is logged', async (_l, c) => {
    if (c === null) rmSync(CONFIG)
    else configure(c)
    await at(ENDED + 3 * MIN)
    expect(h.asked).toEqual([])
    expect(decisions()).toEqual([])
    expect(h.warns).toEqual([])
  })

  it.each([
    ['no agent', { ...ON, agent: undefined }],
    ['a list of agents', { ...ON, agent: ['boni', 'dani'] }],
    ['no task', { ...ON, task: '' }],
    ['an impossible time', { ...ON, time: '25:00' }],
    ['no threshold', { ...ON, minContextTokens: undefined }],
    ['a threshold in thousands', { ...ON, minContextTokens: 150 }],
    ['broken JSON', '{ "enabled": true,'],
  ])('%s: off, with one warning', async (_l, c) => {
    configure(c)
    await at(ENDED + 3 * MIN)
    await at(ENDED + 4 * MIN)
    expect(h.asked).toEqual([])
    expect(decisions()).toEqual([])
    expect(h.warns).toHaveLength(1)
  })

  it('switched on while the dashboard runs: the next round sees it', async () => {
    configure({ ...ON, enabled: false })
    await at(ENDED + 3 * MIN)
    configure(ON)
    await at(ENDED + 4 * MIN)
    expect(h.asked).toEqual(['boni'])
  })
})

describe('the runner', () => {
  it('checks every minute, and stops', async () => {
    vi.setSystemTime(new Date(SLOT - 10 * MIN))
    fillDatabase()
    const runner = m.startFreshStartAfterTask()
    await vi.advanceTimersByTimeAsync(9 * MIN)
    expect(h.asked).toEqual([])
    await vi.advanceTimersByTimeAsync(6 * MIN)
    expect(h.asked).toEqual(['boni'])
    runner.stop()
    rmSync(LOG)
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(h.asked).toHaveLength(1)
  })

  it('web.ts starts it behind servicesOff and stops it on shutdown', () => {
    const src = readFileSync(join(__dirname, '..', 'web.ts'), 'utf-8')
    expect(src).toContain('const freshStartAfterTask = servicesOff ? undefined : startFreshStartAfterTask()')
    expect(src.match(/startFreshStartAfterTask\(\)/g)).toHaveLength(1)
    expect(src).toContain('freshStartAfterTask?.stop()')
  })
})
