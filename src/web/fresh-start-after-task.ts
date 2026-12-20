// A fresh start after one agent's evening task, when its context is large
// (FRESHAFTERTASK1220, card d81df554).
//
// An agent whose rounds are hours apart pays for its whole context again on the
// first request of nearly every round: its prompt cache has expired by then.
// Right after a round the cache is still warm, so the handoff is cheap, and the
// next cold round starts from a smaller context.
//
// OFF unless store/fresh-start-after-task.json says otherwise. The file is read
// on every round, so switching it on or off needs no dashboard restart:
//
//   { "enabled": true, "agent": "dani", "task": "evening-report", "time": "20:45", "minContextTokens": 150000 }
//
// It names ONE agent on purpose. One decision a day: the first time everything
// needed for it is known. If any condition fails at that moment the day is
// skipped, there is no second try. Whether the agent is idle and has nothing
// running is not judged here: requestFreshStart does that, it never forces, and
// its refusal is the reason in the log.
//
// Every decision is one line in store/fresh-start-after-task.jsonl.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseHHMM } from '../auto-restart.js'
import { STORE_DIR } from '../config.js'
import { getPendingMessages, latestTaskRunSince } from '../db.js'
import { logger } from '../logger.js'
import { measureContextTokens, requestFreshStart } from './context-guard-runner.js'

export const INITIAL_DELAY_MS = 75_000
export const INTERVAL_MS = 60_000
/** From the end of the task to the decision: the agent's own closing steps fit in here. */
export const SETTLE_MS = 3 * 60_000
/** Past this much after the end of the task the (1 hour) prompt cache may be gone, and the handoff is no longer cheap. */
export const WARM_WINDOW_MS = 45 * 60_000
/** How long a task that has not run, or has not ended, is waited for. */
export const TASK_WAIT_MS = 60 * 60_000
/** A smaller threshold is a typing mistake: a new session alone starts above it. */
const MIN_THRESHOLD_TOKENS = 10_000

export interface FreshStartAfterTaskConfig {
  agent: string
  task: string
  /** Minutes after local midnight; the run that counts starts at or after it. */
  minuteOfDay: number
  minContextTokens: number
}

/** null = off. `problem` is set when the file asks for it but cannot be understood: that is off too, and is logged. */
export function parseConfig(raw: unknown): { config: FreshStartAfterTaskConfig | null; problem?: string } {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, unknown> : {}
  if (o.enabled !== true) return { config: null }
  const minuteOfDay = parseHHMM(o.time)
  if (typeof o.agent !== 'string' || o.agent === '') return { config: null, problem: 'agent' }
  if (typeof o.task !== 'string' || o.task === '') return { config: null, problem: 'task' }
  if (minuteOfDay === null) return { config: null, problem: 'time' }
  if (typeof o.minContextTokens !== 'number' || !Number.isFinite(o.minContextTokens) || o.minContextTokens < MIN_THRESHOLD_TOKENS) {
    return { config: null, problem: 'minContextTokens' }
  }
  return { config: { agent: o.agent, task: o.task, minuteOfDay, minContextTokens: o.minContextTokens } }
}

export type TaskStep = { step: 'wait' } | { step: 'ready' } | { step: 'skip'; reason: string }

/** Pure: what the task's run since the slot says about deciding now. */
export function taskStep(run: ReturnType<typeof latestTaskRunSince>, slotMs: number, now: number): TaskStep {
  if (!run) return now - slotMs > TASK_WAIT_MS ? { step: 'skip', reason: 'task-did-not-run' } : { step: 'wait' }
  if (run.completed_at === null) return now - slotMs > TASK_WAIT_MS ? { step: 'skip', reason: 'task-not-finished' } : { step: 'wait' }
  if (run.outcome !== 'done') return { step: 'skip', reason: `task-${run.outcome ?? 'unknown'}` }
  const since = now - run.completed_at
  if (since < SETTLE_MS) return { step: 'wait' }
  return since > WARM_WINDOW_MS ? { step: 'skip', reason: 'too-late' } : { step: 'ready' }
}

export type Decision = 'starting' | 'started' | 'skipped'

function readIfThere(file: string): string | null {
  try {
    return readFileSync(file, 'utf-8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

function localDay(d: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** The log is also the memory: a day with any line for this agent has been decided, across dashboard restarts too. */
function decidedOn(log: string | null, day: string, agent: string): boolean {
  return (log ?? '').split('\n').some(line => {
    try {
      const e = JSON.parse(line) as { day?: unknown; agent?: unknown }
      return e.day === day && e.agent === agent
    } catch {
      return false
    }
  })
}

function readConfig(text: string): ReturnType<typeof parseConfig> {
  try {
    return parseConfig(JSON.parse(text))
  } catch {
    return { config: null, problem: 'not valid JSON' }
  }
}

let lastProblem: string | null = null

/** One round. It throws when a file or the database fails, or the request does; the day's log line tells them apart. */
export async function checkFreshStartAfterTask(now: number): Promise<void> {
  const logFile = join(STORE_DIR, 'fresh-start-after-task.jsonl')
  const text = readIfThere(join(STORE_DIR, 'fresh-start-after-task.json'))
  if (text === null) return
  const { config, problem } = readConfig(text)
  if (problem !== undefined && problem !== lastProblem) {
    logger.warn({ problem }, 'fresh start after task: the config file is there, but this in it is not usable; staying off')
  }
  lastProblem = problem ?? null
  if (config === null) return

  const slot = new Date(now)
  slot.setHours(Math.floor(config.minuteOfDay / 60), config.minuteOfDay % 60, 0, 0)
  const { agent, task, minContextTokens } = config
  const day = localDay(slot)
  if (decidedOn(readIfThere(logFile), day, agent)) return

  const t = taskStep(latestTaskRunSince(task, agent, slot.getTime()), slot.getTime(), now)
  if (t.step === 'wait') return

  // Measured for a skipped day too: the log has to show how large the context was.
  const contextTokens = measureContextTokens(agent)
  const record = (decision: Decision, reason: string): void => {
    const entry = { at: new Date().toISOString(), day, agent, task, decision, reason, contextTokens, minContextTokens }
    appendFileSync(logFile, JSON.stringify(entry) + '\n')
    logger.info(entry, 'fresh start after task: decision')
  }

  if (t.step === 'skip') return record('skipped', t.reason)
  if (contextTokens === null) return record('skipped', 'context-unknown')
  if (contextTokens <= minContextTokens) return record('skipped', 'below-threshold')
  if (getPendingMessages(agent).length > 0) return record('skipped', 'pending-messages')

  // Written BEFORE the request: if it cannot be written, nothing starts, and a
  // dashboard that stops half way does not ask a second time.
  record('starting', 'all-conditions-met')
  const r = await requestFreshStart(agent).catch(err => {
    record('skipped', 'request-failed')
    throw err
  })
  if (r.ok) record('started', 'handoff-requested')
  else record('skipped', r.reason)
}

export function startFreshStartAfterTask(): { stop: () => void } {
  const round = (): void => {
    checkFreshStartAfterTask(Date.now()).catch(err => logger.warn({ err }, 'fresh start after task: round failed'))
  }
  const first = setTimeout(round, INITIAL_DELAY_MS)
  const every = setInterval(round, INTERVAL_MS)
  return { stop: () => { clearTimeout(first); clearInterval(every) } }
}
