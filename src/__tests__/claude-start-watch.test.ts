import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('../logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() } }))
const owner = vi.hoisted(() => ({ notifyOwner: vi.fn(async (_text: string, _meta?: unknown) => true) }))
vi.mock('../notify.js', () => ({ notifyOwner: owner.notifyOwner }))

import {
  blockedText, brokenText, createStartProbe, FIRST_PROBE_DELAY_MS, PROBE_INTERVAL_MS, RECHECK_INTERVAL_MS,
  recoveredText, startClaudeStartWatch, type StartProbeResult,
} from '../web/claude-start-watch.js'

const MIN = 60_000
const HOUR = 60 * MIN

let dir: string
let stateFile: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claude-start-watch-'))
  stateFile = join(dir, 'state.json')
  owner.notifyOwner.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('the messages (CLAUDESTARTWATCH1219)', () => {
  let answer: StartProbeResult
  let probes: number
  let sent: string[]
  let online: boolean
  const start = () => startClaudeStartWatch({
    probe: async () => { probes++; return answer },
    notify: async text => { if (online) sent.push(text); return online },
    stateFile,
  })
  beforeEach(() => {
    vi.useFakeTimers()
    answer = 'ok'; probes = 0; sent = []; online = true
  })

  it('a healthy machine: it keeps asking and says nothing', async () => {
    const w = start()
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(probes).toBeGreaterThan(280)
    expect(sent).toEqual([])
    w.stop()
  })

  it('one silent probe is not a case, and two single ones do not add up', async () => {
    const w = start()
    answer = 'silent'
    await vi.advanceTimersByTimeAsync(FIRST_PROBE_DELAY_MS)
    answer = 'ok'
    await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS)
    answer = 'silent'
    await vi.advanceTimersByTimeAsync(PROBE_INTERVAL_MS)
    answer = 'ok'
    await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS)
    expect(probes).toBe(4)
    expect(sent).toEqual([])
    w.stop()
  })

  it('a 7 hour night: one message within minutes, one when it is over', async () => {
    const w = start()
    answer = 'silent'
    await vi.advanceTimersByTimeAsync(FIRST_PROBE_DELAY_MS + RECHECK_INTERVAL_MS)
    expect(sent).toEqual([blockedText(1)])
    await vi.advanceTimersByTimeAsync(7 * HOUR)
    expect(sent).toHaveLength(1)
    answer = 'ok'
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(sent).toEqual([blockedText(1), recoveredText(422)])
    w.stop()
  })

  it('the next case gets its own message', async () => {
    const w = start()
    for (const a of ['silent', 'ok', 'silent', 'ok'] as const) {
      answer = a
      await vi.advanceTimersByTimeAsync(20 * MIN)
    }
    expect(sent.map(t => t[0])).toEqual(['⚠', '✅', '⚠', '✅'])
    w.stop()
  })

  it('a message that did not go out is sent later, once', async () => {
    const w = start()
    answer = 'silent'; online = false
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(sent).toEqual([])
    online = true
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(sent).toHaveLength(1)
    online = false; answer = 'ok'
    await vi.advanceTimersByTimeAsync(10 * MIN)
    online = true
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(sent).toHaveLength(2)
    expect(sent[1]).toContain('✅')
    w.stop()
  })

  it('a dashboard restart neither repeats the alert nor loses the all-clear', async () => {
    const first = start()
    answer = 'silent'
    await vi.advanceTimersByTimeAsync(10 * MIN)
    first.stop()
    expect(existsSync(stateFile)).toBe(true)
    const second = start()
    await vi.advanceTimersByTimeAsync(30 * MIN)
    expect(sent).toHaveLength(1)
    answer = 'ok'
    await vi.advanceTimersByTimeAsync(5 * MIN)
    expect(sent).toHaveLength(2)
    expect(existsSync(stateFile)).toBe(false)
    second.stop()
  })

  it('a claude that ends with an error: its own advice, one message, one all-clear', async () => {
    const w = start()
    answer = 'error'
    await vi.advanceTimersByTimeAsync(FIRST_PROBE_DELAY_MS)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS)
    expect(sent).toEqual([brokenText(1)])
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(sent).toHaveLength(1)
    answer = 'ok'
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(sent).toEqual([brokenText(1), recoveredText(62)])
    w.stop()
  })

  it('one error is not a case', async () => {
    const w = start()
    answer = 'error'
    await vi.advanceTimersByTimeAsync(FIRST_PROBE_DELAY_MS)
    answer = 'ok'
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(sent).toEqual([])
    w.stop()
  })

  it('silence and errors in turn are one case, and the latest one picks the advice', async () => {
    const w = start()
    answer = 'silent'
    await vi.advanceTimersByTimeAsync(FIRST_PROBE_DELAY_MS)
    answer = 'error'
    await vi.advanceTimersByTimeAsync(RECHECK_INTERVAL_MS)
    expect(sent).toEqual([brokenText(1)])
    for (const a of ['silent', 'error', 'silent'] as const) {
      answer = a
      await vi.advanceTimersByTimeAsync(10 * MIN)
    }
    expect(sent).toHaveLength(1)
    w.stop()
  })

  it('stop ends it', async () => {
    const w = start()
    w.stop()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(probes).toBe(0)
  })

  it('by default the message goes to the owner directly, not through an agent', async () => {
    const w = startClaudeStartWatch({ probe: async () => 'silent', stateFile })
    await vi.advanceTimersByTimeAsync(FIRST_PROBE_DELAY_MS + RECHECK_INTERVAL_MS)
    expect(owner.notifyOwner).toHaveBeenCalledTimes(1)
    expect(owner.notifyOwner.mock.calls[0]![0]).toBe(blockedText(1))
    w.stop()
  })
})

describe('the text says what to do', () => {
  it('on a Mac it sends the owner to the screen, elsewhere it does not talk about a Mac', () => {
    expect(blockedText(3, 'darwin')).toContain('nézz rá a Mac képernyőjére')
    expect(blockedText(3, 'darwin')).toContain('Ha nem vagy biztos benne, ne hagyd jóvá, és írj nekem, amint elérhető vagyok.')
    expect(blockedText(3, 'linux')).not.toContain('Mac')
    for (const t of [blockedText(3, 'darwin'), blockedText(3, 'linux'), brokenText(3), recoveredText(3)]) expect(t).not.toContain('\u2014')
  })
})

describe('the text for a claude that ends with an error', () => {
  it('asks the owner to write back, not to approve anything on the screen', () => {
    expect(brokenText(3)).toContain('Írj nekem, hogy nézzek rá.')
    expect(brokenText(3)).toContain('nincs mit jóváhagynod')
    expect(brokenText(3)).not.toContain('nézz rá a Mac')
  })
})

describe('the length of the case', () => {
  it('is in minutes up to two hours, in hours above', () => {
    expect(recoveredText(120)).toContain('Kb. 120 percig állt.')
    expect(recoveredText(121)).toContain('Kb. 2 órán át állt.')
    expect(recoveredText(422)).toContain('Kb. 7 órán át állt.')
  })
})

describe('the dashboard runs it', () => {
  const web = readFileSync(join(__dirname, '..', 'web.ts'), 'utf-8')
  it('starts it with the other services and stops it on shutdown', () => {
    expect(web).toContain('const claudeStartWatch = servicesOff ? undefined : startClaudeStartWatch()')
    expect(web).toContain('claudeStartWatch?.stop()')
  })
})

describe('the probe, with real processes', () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  function stub(body: string): string {
    const p = join(dir, 'claude')
    writeFileSync(p, `#!/bin/sh\necho $$ >> "${dir}/pids"\n${body}\n`)
    chmodSync(p, 0o755)
    return p
  }
  const pids = () => readFileSync(join(dir, 'pids'), 'utf-8').trim().split('\n').map(Number)

  it('an answer is ok; an error exit, a kill by the system and a missing binary are errors', async () => {
    const ok = stub('echo 1.2.3')
    expect(await createStartProbe(() => ok).probe()).toBe('ok')
    const bad = stub('exit 3')
    expect(await createStartProbe(() => bad).probe()).toBe('error')
    const killed = stub('kill -9 $$')
    expect(await createStartProbe(() => killed).probe()).toBe('error')
    expect(await createStartProbe(() => join(dir, 'none')).probe()).toBe('error')
    expect(await createStartProbe(() => null).probe()).toBe('error')
  })

  it('a start that hangs and ignores a polite signal is silent, and leaves no process behind', async () => {
    const hang = stub("trap '' TERM INT HUP\nwhile :; do sleep 1; done")
    const p = createStartProbe(() => hang, 1500)
    expect(await p.probe()).toBe('silent')
    expect(pids()).toHaveLength(1)
    expect(alive(pids()[0]!)).toBe(false)
    expect(await p.probe()).toBe('silent')
    expect(pids()).toHaveLength(2)
    expect(pids().some(alive)).toBe(false)
  })

  it('while one probe is still there, no second process is started', async () => {
    const hang = stub('exec sleep 60')
    const p = createStartProbe(() => hang, 30_000)
    const first = p.probe()
    await vi.waitFor(() => expect(existsSync(join(dir, 'pids'))).toBe(true))
    expect(await p.probe()).toBe('silent')
    await first
    expect(pids()).toHaveLength(1)
    expect(alive(pids()[0]!)).toBe(false)
  })

  it('stop kills a running probe', async () => {
    const hang = stub('exec sleep 60')
    const p = createStartProbe(() => hang, 30_000)
    const result = p.probe()
    await vi.waitFor(() => expect(existsSync(join(dir, 'pids'))).toBe(true))
    p.stop()
    await result
    expect(alive(pids()[0]!)).toBe(false)
  })
})
