// FORK, v1.54.1 merge (2026-12-03): upstream's per-agent engine (claude | codex) and the fork's (claude | copilot |
// antigravity, Péter GO 14132, the Pilot / Agy fallback engines) share the "engine" key of agent-config.json. Before
// the bridge the v1.54 launch dispatch threw on copilot / antigravity and refused the start. Both readers are measured
// on a real agent-config.json: upstream's sees "not codex", the fork's sees its own engine; codex is unchanged.
import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const sandbox = mkdtempSync(join(resolve('.'), '.fork-engine-test-'))
afterAll(() => rmSync(sandbox, { recursive: true, force: true }))

vi.mock('../config.js', async (original) => ({
  ...await original<typeof import('../config.js')>(),
  get PROJECT_ROOT() { return sandbox },
  get STORE_DIR() { return join(sandbox, 'store') },
}))

const { resolveAgentEngine, validateAgentEngine, FORK_ENGINES } = await import('../web/agent-engine.js')
const { readAgentEngine, readAgentEngineConfig, readAgentEngineConfigSafe } = await import('../web/agent-config.js')

function agentWith(name: string, config: Record<string, unknown>): string {
  const dir = join(sandbox, 'agents', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'agent-config.json'), JSON.stringify(config))
  return name
}

describe('the fork engines on upstream\'s codex axis', () => {
  it('copilot and antigravity resolve to claude (not codex); claude, codex and blank keep upstream\'s meaning', () => {
    expect([...FORK_ENGINES].sort()).toEqual(['antigravity', 'copilot'])
    expect(resolveAgentEngine('copilot')).toBe('claude')
    expect(resolveAgentEngine('antigravity')).toBe('claude')
    expect(resolveAgentEngine('claude')).toBe('claude')
    expect(resolveAgentEngine(undefined)).toBe('claude')
    expect(resolveAgentEngine('')).toBe('claude')
    expect(resolveAgentEngine('codex')).toBe('codex')
  })

  it('anything else is still refused (the bridge names two values, it does not open the field)', () => {
    expect(() => resolveAgentEngine('gemini')).toThrow(/engine must be claude or codex/)
    expect(() => resolveAgentEngine('Copilot')).toThrow()
    expect(() => resolveAgentEngine(1)).toThrow()
  })

  it('validateAgentEngine (create and PUT) accepts a fork engine with no codex fields; codex still needs its config dir', () => {
    expect(validateAgentEngine({ engine: 'copilot' })).toEqual({ engine: 'claude', codexConfigDir: null, codexIdentity: 'seat', codexSandbox: 'full-access' })
    expect(validateAgentEngine({ engine: 'antigravity' }).engine).toBe('claude')
    expect(() => validateAgentEngine({ engine: 'codex' })).toThrow(/codexConfigDir is required/)
    // a codex-only field on a fork engine is refused like on claude
    expect(() => validateAgentEngine({ engine: 'copilot', codexSandbox: 'relay' })).toThrow(/requires engine 'codex'/)
  })
})

describe('both readers on a real agent-config.json', () => {
  it('copilot: upstream\'s reader does not throw (the launch dispatch goes on), the fork\'s reader launches copilot', () => {
    const name = agentWith('pilot-x', { engine: 'copilot', model: 'claude-sonnet-5-5' })
    expect(() => readAgentEngineConfig(name)).not.toThrow()
    expect(readAgentEngineConfig(name).engine).toBe('claude')
    expect(readAgentEngine(name)).toBe('copilot')
  })

  it('antigravity: the same', () => {
    const name = agentWith('agy-x', { engine: 'antigravity' })
    expect(readAgentEngineConfig(name).engine).toBe('claude')
    expect(readAgentEngine(name)).toBe('antigravity')
  })

  it('neither waits for an owner confirmation: the boundary store (v1.56.0) must not stop their start', () => {
    for (const engine of ['copilot', 'antigravity']) {
      expect(readAgentEngineConfig(agentWith(`start-${engine}`, { engine })).pending, engine).toBeUndefined()
    }
  })

  it('codex and claude are unchanged; an unknown engine waits for the owner and reads as claude (upstream, CODEXCONFHATAR1212)', () => {
    expect(readAgentEngine(agentWith('plain-x', { engine: 'claude' }))).toBe('claude')
    expect(readAgentEngine(agentWith('none-x', {}))).toBe('claude')
    const bad = agentWith('bad-x', { engine: 'gemini' })
    expect(readAgentEngineConfig(bad).pending).toEqual(['engine'])
    expect(readAgentEngineConfigSafe(bad).engine).toBe('claude')
    expect(readAgentEngine(bad)).toBe('claude')
  })
})
