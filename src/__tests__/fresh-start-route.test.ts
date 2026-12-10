// POST /api/agents/:name/fresh-start (card d81df554): what a caller gets. The
// sequence itself is in context-guard-fresh-start-request.test.ts; here only the
// request function is stubbed, the route handler is the real one.
import { Readable } from 'node:stream'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const requestFreshStart = vi.fn()
vi.mock('../web/context-guard-runner.js', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../web/context-guard-runner.js')>()
  return { ...orig, requestFreshStart: (...a: unknown[]) => requestFreshStart(...a) }
})

const { tryHandleAgents } = await import('../web/routes/agents.js')
const { MAIN_AGENT_ID, PROJECT_ROOT } = await import('../config.js')
const { agentDir } = await import('../web/agent-config.js')
type RouteContext = import('../web/routes/types.js').RouteContext

const KNOWN = 'zz-fresh-start-route'

async function call(name: string, method = 'POST', body = '{}') {
  const out: { status: number; body: Record<string, unknown> | null } = { status: 0, body: null }
  const res = {
    writeHead(status: number) { out.status = status; return res },
    setHeader() { return res },
    end(chunk?: string) { if (chunk) out.body = JSON.parse(chunk) as Record<string, unknown> },
  }
  const req = Readable.from([Buffer.from(body)]) as unknown as RouteContext['req']
  const url = new URL(`http://localhost:3420/api/agents/${encodeURIComponent(name)}/fresh-start`)
  const handled = await tryHandleAgents({ req, res, path: url.pathname, method, url } as unknown as RouteContext, join(PROJECT_ROOT, 'web'))
  return { handled, ...out }
}

beforeAll(() => { mkdirSync(agentDir(KNOWN), { recursive: true }) })
afterAll(() => { rmSync(agentDir(KNOWN), { recursive: true, force: true }) })
beforeEach(() => { requestFreshStart.mockReset() })

describe('POST /api/agents/:name/fresh-start', () => {
  it('begun: 202 with the context size and the deadline', async () => {
    requestFreshStart.mockResolvedValue({ ok: true, contextTokens: 236_000, deadlineMs: 5 })
    const r = await call(KNOWN)
    expect(r.status).toBe(202)
    expect(r.body).toEqual({ ok: true, phase: 'await-handoff', contextTokens: 236_000, deadlineMs: 5 })
    expect(requestFreshStart).toHaveBeenCalledWith(KNOWN)
  })

  it.each(['busy', 'background-work'])('refused (%s): 409 with the reason, and no body forces it', async (reason) => {
    requestFreshStart.mockResolvedValue({ ok: false, reason })
    const r = await call(KNOWN, 'POST', '{"force":true}')
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ error: 'fresh-start-refused', reason })
    expect(requestFreshStart.mock.calls).toEqual([[KNOWN]])
  })

  it('the main agent: 409, without asking the runner', async () => {
    const r = await call(MAIN_AGENT_ID)
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ error: 'fresh-start-refused', reason: 'main-agent' })
    expect(requestFreshStart).not.toHaveBeenCalled()
  })

  it('an unknown agent: 404; a GET starts nothing', async () => {
    expect((await call('zz-no-such-agent')).status).toBe(404)
    await call(KNOWN, 'GET')
    expect(requestFreshStart).not.toHaveBeenCalled()
  })
})
