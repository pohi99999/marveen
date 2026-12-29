// WORKEREFFORT1222: AGENT_EFFORT_LEVEL reaches the two background workers, by their explicit names only (worker,
// worker-fast), as env.CLAUDE_CODE_EFFORT_LEVEL in the worker's own config-root settings.json. Without a setting for
// them the file is what it was: '*' and a bare level mean the agents, and a removed setting leaves nothing behind.
import { it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The host's home, login, Keychain and store are never touched: same isolation as agent-worker-cred-promote.test.ts.
const H = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('node:fs') as typeof import('node:fs')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const os = require('node:os') as typeof import('node:os')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('node:path') as typeof import('node:path')
  return { store: fs.mkdtempSync(path.join(os.tmpdir(), 'worker-effort-store-')), home: '' }
})
vi.mock('../config.js', async (orig) => ({ ...(await orig<typeof import('../config.js')>()), STORE_DIR: H.store }))
vi.mock('node:os', async (orig) => {
  const o = await orig<typeof import('node:os')>()
  return { ...o, homedir: () => H.home || o.homedir() }
})
vi.mock('../web/agent-process.js', async (orig) => ({
  ...(await orig<typeof import('../web/agent-process.js')>()),
  hasFleetOauthToken: () => false,
}))
vi.mock('node:child_process', async (orig) => {
  const o = await orig<typeof import('node:child_process')>()
  const real = o.execFileSync as unknown as (file: string, args?: unknown, opts?: unknown) => unknown
  const execFileSync = (file: string, args?: unknown, opts?: unknown) => {
    if (file === '/usr/bin/security') throw new Error('Keychain stubbed in this test')
    return real(file, args, opts)
  }
  return { ...o, execFileSync: execFileSync as unknown as typeof o.execFileSync }
})
vi.mock('../web/claude-credentials.js', async (orig) => ({
  ...(await orig<typeof import('../web/claude-credentials.js')>()),
  readClaudeCodeOauthJson: () => null,
}))

const { ensureWorkerCwd, makeWorkerCtx, workerContexts } = await import('../web/agent-worker.js')
const { getSettingDefinition, validateSettingValue, workerEffortLevelFor } = await import('../config-registry.js')
const { setOverride, clearOverride } = await import('../settings-store.js')

const KEY = 'AGENT_EFFORT_LEVEL'
type Name = 'worker' | 'worker-fast'
const ctxOf = (name: Name) => makeWorkerCtx(`effort-test-${name}`, join(H.home, name), null, null, 'X', name)
const settingsPath = (name: Name) => join(ctxOf(name).configDir, 'settings.json')
/** Starts the worker's folder as a launch does, and returns its settings.json as text. */
const launch = (name: Name) => { ensureWorkerCwd(ctxOf(name)); return readFileSync(settingsPath(name), 'utf-8') }

beforeEach(() => {
  H.home = mkdtempSync(join(tmpdir(), 'worker-effort-home-'))
  clearOverride(KEY)
})
afterEach(() => { clearOverride(KEY); rmSync(H.home, { recursive: true, force: true }); H.home = '' })
afterAll(() => rmSync(H.store, { recursive: true, force: true }))

it('each worker gets its own level, and only its own', () => {
  setOverride(KEY, 'worker=medium,worker-fast=low,tablaor=high')
  expect(JSON.parse(launch('worker')).env).toEqual({ CLAUDE_CODE_EFFORT_LEVEL: 'medium' })
  expect(JSON.parse(launch('worker-fast')).env).toEqual({ CLAUDE_CODE_EFFORT_LEVEL: 'low' })
  // the level is added to the gated settings, never written in their place
  expect(JSON.stringify(JSON.parse(launch('worker')).hooks.PreToolUse[0])).toContain('fleet-freeze-gate.sh')
  setOverride(KEY, 'worker=medium')
  expect(JSON.parse(launch('worker-fast'))).not.toHaveProperty('env')
})

it('without a level for the workers the file is byte-identical, whatever the agents are given', () => {
  const before = launch('worker')
  expect(JSON.parse(before)).not.toHaveProperty('env')
  for (const value of ['medium', '*=medium', 'tablaor=medium,uzemelteto=medium', 'marveen-worker=medium']) {
    setOverride(KEY, value)
    expect(launch('worker'), value).toBe(before)
  }
})

it('a removed level is gone at the next start, and no other env entry comes back with it', () => {
  const before = launch('worker')
  setOverride(KEY, 'worker=medium')
  launch('worker')
  clearOverride(KEY)
  expect(launch('worker')).toBe(before)
  // an env the worker wrote into its own settings is still dropped (WORKER_SETTINGS_STRIPPED_KEYS), with a level too
  setOverride(KEY, 'worker=medium')
  mkdirSync(ctxOf('worker').configDir, { recursive: true })
  writeFileSync(settingsPath('worker'), JSON.stringify({ ...JSON.parse(before), env: { NODE_OPTIONS: '--x', CLAUDE_CODE_EFFORT_LEVEL: 'max' } }))
  expect(JSON.parse(launch('worker')).env).toEqual({ CLAUDE_CODE_EFFORT_LEVEL: 'medium' })
})

it('the two live workers carry the two names, and the setting accepts them', () => {
  expect(workerContexts().map((c) => c.effortName)).toEqual(['worker', 'worker-fast'])
  const def = getSettingDefinition(KEY)!
  expect(validateSettingValue(def, 'tablaor=medium,worker=medium,worker-fast=medium').ok).toBe(true)
  // xhigh is a level since upstream v1.58.0
  expect(validateSettingValue(def, 'worker=xhigh').ok).toBe(true)
  expect(workerEffortLevelFor('worker=xhigh', 'worker')).toBe('xhigh')
  expect(validateSettingValue(def, 'worker=utmost').ok).toBe(false)
  expect(workerEffortLevelFor('worker=utmost', 'worker')).toBeNull()
})
