import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, lstatSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// BEHAVIOUR test for the HEARTBEAT_DISABLED_PLUGINS line (kanban 6281e213, Ellenor 10375).
// The sibling heartbeat-worker-isolation.test.ts only greps the SOURCE ("the string is there"); it
// would stay green if the loop that writes enabledPlugins:false were deleted or its list emptied.
// This test RUNS ensureHeartbeatWorkerCwd() against a throw-away HOME and reads the settings.json it wrote.
//
// ensureHeartbeatWorkerCwd is exported for this test.
// The macOS Keychain read is mocked out, so no real credential is touched.

vi.mock('node:child_process', async (orig) => ({ ...(await orig<typeof import('node:child_process')>()), execFileSync: () => '' }))
vi.mock('../db.js', () => ({ getHeartbeatKanbanSummary: () => ({}), getActiveScheduledTaskCount: () => 0 }))
vi.mock('../google-api.js', () => ({ getCalendarEvents: async () => [] }))
vi.mock('../agent.js', () => ({ runAgent: async () => ({}) }))
vi.mock('../notify.js', () => ({ notifyOwner: async () => {} }))
vi.mock('../settings-store.js', () => ({ getEffectiveSettingValue: () => undefined }))
vi.mock('../web/agent-process.js', () => ({ getMainParkedState: () => ({}) }))

import { CHANNEL_PLUGIN_IDS } from '../web/plugin-ids.js'
import { DISABLED_BUILTIN_PLUGIN_IDS } from '../web/builtin-plugin-ids.js'
import { PROJECT_ROOT } from '../config.js'

const WORKER = join(PROJECT_ROOT, 'agents', 'heartbeat-worker')
const CONFIG = join(WORKER, '.claude-config')
const SETTINGS = join(CONFIG, 'settings.json')
const MUST_BE_OFF = [...Object.values(CHANNEL_PLUGIN_IDS), ...DISABLED_BUILTIN_PLUGIN_IDS]
const read = (p: string) => JSON.parse(readFileSync(p, 'utf-8'))

let home: string
let realHome: string | undefined

async function run() {
  vi.resetModules()
  const m = await import('../heartbeat.js')
  m.ensureHeartbeatWorkerCwd()
}

beforeEach(() => {
  realHome = process.env.HOME
  home = mkdtempSync(join(tmpdir(), 'hb-home-'))
  process.env.HOME = home
  mkdirSync(join(home, '.claude'), { recursive: true })
  rmSync(WORKER, { recursive: true, force: true })
})
afterEach(() => {
  process.env.HOME = realHome
  rmSync(home, { recursive: true, force: true })
  rmSync(WORKER, { recursive: true, force: true })
})

describe('ensureHeartbeatWorkerCwd writes the isolated settings.json (behaviour, not source text)', () => {
  it('turns EVERY channel plugin and EVERY disabled built-in off, even when the user-scope settings enable them', async () => {
    const userSettings = { enabledPlugins: Object.fromEntries([...MUST_BE_OFF, 'some-other@market'].map((id) => [id, true])), hooks: { x: 1 } }
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify(userSettings))
    await run()
    const out = read(SETTINGS)
    expect(MUST_BE_OFF.length).toBeGreaterThanOrEqual(7) // 5 channel + 2 built-in: an emptied list must not pass
    for (const id of MUST_BE_OFF) expect(out.enabledPlugins[id], id).toBe(false)
    // the user-scope content is NOT imported (only the flip is intended)
    expect(out.enabledPlugins['some-other@market']).toBeUndefined()
    expect(out.hooks).toBeUndefined()
  })

  it('flips a stale "true" left in the worker file by an earlier tick, and keeps unrelated keys', async () => {
    mkdirSync(CONFIG, { recursive: true })
    writeFileSync(SETTINGS, JSON.stringify({ enabledPlugins: { [CHANNEL_PLUGIN_IDS.telegram]: true, 'keep@me': true }, hooks: { keep: 1 } }))
    await run()
    const out = read(SETTINGS)
    expect(out.enabledPlugins[CHANNEL_PLUGIN_IDS.telegram]).toBe(false)
    for (const id of MUST_BE_OFF) expect(out.enabledPlugins[id], id).toBe(false)
    expect(out.enabledPlugins['keep@me']).toBe(true)
    expect(out.hooks).toEqual({ keep: 1 })
  })

  it('replaces a settings.json SYMLINK with its own file and leaves the user file untouched', async () => {
    const userFile = join(home, '.claude', 'settings.json')
    const original = JSON.stringify({ enabledPlugins: { [CHANNEL_PLUGIN_IDS.telegram]: true } })
    writeFileSync(userFile, original)
    mkdirSync(CONFIG, { recursive: true })
    symlinkSync(userFile, SETTINGS)
    await run()
    expect(lstatSync(SETTINGS).isSymbolicLink()).toBe(false)
    expect(read(SETTINGS).enabledPlugins[CHANNEL_PLUGIN_IDS.telegram]).toBe(false)
    expect(readFileSync(userFile, 'utf-8')).toBe(original)
  })

  it('survives a corrupt worker settings.json and is idempotent on a second run', async () => {
    mkdirSync(CONFIG, { recursive: true })
    writeFileSync(SETTINGS, '{not json')
    await run()
    for (const id of MUST_BE_OFF) expect(read(SETTINGS).enabledPlugins[id], id).toBe(false)
    const first = readFileSync(SETTINGS, 'utf-8')
    await run()
    expect(readFileSync(SETTINGS, 'utf-8')).toBe(first)
    expect(existsSync(join(WORKER, '.mcp.json'))).toBe(true)
  })
})
