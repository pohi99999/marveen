// Can a claude process start on this machine at all? (CLAUDESTARTWATCH1219)
//
// Measured 2026-12-19: after a host reboot macOS showed its own approval prompt
// for the freshly updated Claude Code binary and held every start of it for
// 7 hours. No agent was up, the main session included, so nobody could tell the
// owner. The dashboard was up, and its own `claude --version` probe timed out 30
// times that night, but that was only a log line.
//
// So the dashboard asks regularly, and tells the owner directly on the
// install's channel, without any agent in the path. One message per case, one
// when it is over. The probe normally answers in about 0.01 s, so a 10 s
// silence twice in a row, a minute apart, is not load.
//
// A probe that ends with an error (no binary, a bad exit code, killed by the
// system) stops the agents just the same, so it is the same case with the same
// count. Only the advice differs: there is nothing to approve on the screen,
// somebody has to look at it.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { STORE_DIR } from '../config.js'
import { logger } from '../logger.js'
import { notifyOwner } from '../notify.js'
import { tryResolveFromPath } from '../platform.js'
import { atomicWriteFileSync } from './atomic-write.js'

export type StartProbeResult = 'ok' | 'silent' | 'error'

export const FIRST_PROBE_DELAY_MS = 60_000
export const PROBE_INTERVAL_MS = 5 * 60_000
// After a failed probe, and while a message still has to go out.
export const RECHECK_INTERVAL_MS = 60_000
export const PROBE_TIMEOUT_MS = 10_000
export const FAILED_PROBES_TO_ALERT = 2
// How long a killed probe may take to exit before it counts as stuck.
const KILL_GRACE_MS = 5_000

export interface StartWatchState {
  // Failed probes in a row, silent or ended with an error.
  failed: number
  // Epoch ms of the first failed probe of this case, null when there is none.
  since: number | null
  // The owner has been told about this case.
  alerted: boolean
}

export const IDLE_STATE: StartWatchState = { failed: 0, since: null, alerted: false }

// Pure: the next state, and the message that is due now, if any. The caller
// sets `alerted` only when the message went out. When silence and errors mix,
// the latest one picks the advice.
export function stepStartWatch(
  prev: StartWatchState,
  result: StartProbeResult,
  now: number,
): { next: StartWatchState; due: 'blocked' | 'broken' | 'recovered' | null } {
  if (result === 'ok') return prev.alerted ? { next: prev, due: 'recovered' } : { next: IDLE_STATE, due: null }
  const next = { ...prev, failed: prev.failed + 1, since: prev.since ?? now }
  if (next.alerted || next.failed < FAILED_PROBES_TO_ALERT) return { next, due: null }
  return { next, due: result === 'silent' ? 'blocked' : 'broken' }
}

function minutesSince(since: number | null, now: number): number {
  return Math.max(1, Math.round((now - (since ?? now)) / 60_000))
}

export function blockedText(minutes: number, platform: NodeJS.Platform = process.platform): string {
  const head = `⚠️ A Claude Code nem tud elindulni a gépen, legalább ${minutes} perce. Amíg ez tart, a most induló ügynökök állnak.\n\n`
  if (platform !== 'darwin') return `${head}Mit tegyél: nézz rá a gépre, mert az ok innen nem látszik. Ha megoldódott, írok.`
  return `${head}Mit tegyél: nézz rá a Mac képernyőjére. Lehet, hogy a Mac azt kérdezi, elindulhat-e a Claude Code. Ha ilyen kérdést látsz, és tényleg a Claude Code-ról szól, hagyd jóvá. Ha nem vagy biztos benne, ne hagyd jóvá, és írj nekem, amint elérhető vagyok.\n\nHa nincs ilyen kérdés, más az ok, azt a gépnél kell megnézni. Ha megoldódott, írok.`
}

// "Me" in these texts is the main agent: they arrive in its own chat.
export function brokenText(minutes: number): string {
  return `⚠️ A Claude Code hibával leáll vagy hiányzik a gépről, legalább ${minutes} perce. Amíg ez tart, a most induló ügynökök állnak.\n\nMit tegyél: a képernyőn most nincs mit jóváhagynod. Írj nekem, hogy nézzek rá. Ha nem válaszolok, én sem futok: akkor a gépnél kell megnézni. Ha megoldódott, írok.`
}

export function recoveredText(minutes: number): string {
  const length = minutes > 120 ? `${Math.round(minutes / 60)} órán át` : `${minutes} percig`
  return `✅ A Claude Code újra el tud indulni a gépen. Kb. ${length} állt.`
}

// A probe that leaves nothing behind. SIGKILL, because a held process need not
// act on a polite signal; the result waits for the real exit. If even that does
// not come, no second process is started beside it: later probes answer
// 'silent' until the old one is gone. So at most one can ever hang. Not
// detached on purpose: a service manager that stops the dashboard then stops
// the probe with it.
export function createStartProbe(
  resolveBin: () => string | null = () => tryResolveFromPath('claude'),
  timeoutMs: number = PROBE_TIMEOUT_MS,
  killGraceMs: number = KILL_GRACE_MS,
): { probe: () => Promise<StartProbeResult>; stop: () => void } {
  let running: ReturnType<typeof spawn> | null = null
  const probe = (): Promise<StartProbeResult> => {
    if (running != null) {
      running.kill('SIGKILL')
      return Promise.resolve('silent')
    }
    const bin = resolveBin()
    if (bin == null) {
      logger.warn('claude start watch: there is no claude binary')
      return Promise.resolve('error')
    }
    return new Promise(resolve => {
      let timedOut = false
      let grace: ReturnType<typeof setTimeout> | undefined
      const child = spawn(bin, ['--version'], { stdio: 'ignore' })
      running = child
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
        grace = setTimeout(() => {
          logger.warn({ pid: child.pid }, 'claude start watch: the killed probe has not exited yet; no new one is started until it does')
          resolve('silent')
        }, killGraceMs)
      }, timeoutMs)
      const done = (result: StartProbeResult): void => {
        clearTimeout(timer)
        clearTimeout(grace)
        if (running === child) running = null
        resolve(timedOut ? 'silent' : result)
      }
      child.once('error', err => {
        logger.warn({ err: err.message }, 'claude start watch: the probe could not be started')
        done('error')
      })
      child.once('exit', (code, signal) => {
        if (code !== 0 && !timedOut) logger.warn({ code, signal }, 'claude start watch: claude --version ended with an error')
        done(code === 0 ? 'ok' : 'error')
      })
    })
  }
  return { probe, stop: () => { running?.kill('SIGKILL') } }
}

// The open case outlives a dashboard restart: without this a restart would
// repeat the alert, or never send the all-clear.
function loadState(file: string): StartWatchState {
  try {
    const d = JSON.parse(readFileSync(file, 'utf-8')) as { since?: unknown }
    if (typeof d.since === 'number' && Number.isFinite(d.since)) return { failed: FAILED_PROBES_TO_ALERT, since: d.since, alerted: true }
  } catch { /* no open case */ }
  return IDLE_STATE
}

function saveState(file: string, state: StartWatchState): void {
  try {
    if (state.alerted) atomicWriteFileSync(file, JSON.stringify({ since: state.since }) + '\n')
    else if (existsSync(file)) unlinkSync(file)
  } catch (err) {
    logger.warn({ err }, 'claude start watch: the state could not be saved')
  }
}

export interface StartWatchDeps {
  probe?: () => Promise<StartProbeResult>
  notify?: (text: string) => Promise<boolean>
  stateFile?: string
}

export function startClaudeStartWatch(deps: StartWatchDeps = {}): { stop: () => void } {
  const own = createStartProbe()
  const probe = deps.probe ?? own.probe
  const notify = deps.notify ?? ((text: string) => notifyOwner(text, { kind: 'claude-start' }))
  const file = deps.stateFile ?? join(STORE_DIR, 'claude-start-watch.json')
  let state = loadState(file)
  let stopped = false
  let timer: ReturnType<typeof setTimeout>

  // A chain, not an interval: a slow probe can never overlap the next one.
  const tick = async (): Promise<void> => {
    try {
      const result = await probe()
      if (stopped) return
      const now = Date.now()
      const { next, due } = stepStartWatch(state, result, now)
      state = next
      if (result === 'silent') logger.warn({ failed: state.failed, alerted: state.alerted }, 'claude start watch: claude --version gave no answer')
      if (due != null) {
        const minutes = minutesSince(state.since, now)
        // After a reboot the network may not be up yet: the case is marked as
        // told, or closed, only when the message went out; else the next round
        // tries again.
        const text = { blocked: blockedText, broken: brokenText, recovered: recoveredText }[due](minutes)
        if (await notify(text)) {
          state = due === 'recovered' ? IDLE_STATE : { ...state, alerted: true }
          saveState(file, state)
        }
      }
    } catch (err) {
      logger.warn({ err }, 'claude start watch: round failed')
    } finally {
      if (!stopped) schedule(state === IDLE_STATE ? PROBE_INTERVAL_MS : RECHECK_INTERVAL_MS)
    }
  }
  const schedule = (ms: number): void => {
    timer = setTimeout(() => { void tick() }, ms)
    timer.unref?.()
  }
  schedule(FIRST_PROBE_DELAY_MS)
  return { stop: () => { stopped = true; clearTimeout(timer); own.stop() } }
}
