// The owner's one-time yes for a calendar invite or a Drive share, given with the Telegram button, end to end:
// the real gate (python, in a throwaway install root) denies and prints its recipe -> the request is filed on the
// real route with exactly that recipe -> the Telegram message carries the buttons -> the press arrives as the line
// the patched plugin writes -> the real gate lets that one call through, once. SANDBOX: a temp root and database,
// and `fetch` is a recorder, so nothing reaches Telegram or Google.
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

vi.mock('../config.js', async (orig) => ({
  ...(await orig<typeof import('../config.js')>()),
  CHANNEL_PROVIDER: 'telegram', TELEGRAM_BOT_TOKEN: 'test-token', ALLOWED_CHAT_ID: '777001', MAIN_AGENT_ID: 'marveen',
}))
vi.mock('../owner-chat.js', async (orig) => ({
  ...(await orig<typeof import('../owner-chat.js')>()), resolveOwnerChatId: () => '777001', ownerAlertChatOverride: () => null,
}))

const db = await import('../db.js')
const routes = await import('../web/routes/approvals.js')
const { pollApprovalCallbacks } = await import('../web/approval-callbacks.js')

const OWNER = 777001
const REPO_HOOKS = join(import.meta.dirname, '..', '..', 'scripts', 'hooks')
const CREATE = 'mcp__claude_ai_Google_Calendar__create_event'
const UPDATE = 'mcp__claude_ai_Google_Calendar__update_event'
const SHARE = 'mcp__google-drive__shareFile'
const INVITE = {
  summary: 'Mérés', startTime: '2027-01-05T10:00:00+01:00', endTime: '2027-01-05T11:00:00+01:00',
  attendeeEmails: ['vendeg@example.com'],
}
const FILE_SHARE = { fileId: 'file-1', emailAddress: 'vendeg@example.com', role: 'reader', type: 'user' }

let root: string
let sent: Array<{ method: string; body: any }>
let lineNo = 0

function gate(tool: string, input: Record<string, unknown>, env: Record<string, string> = {}): { code: number | null; err: string } {
  const r = spawnSync('python3', ['-I', '-S', join(root, 'scripts', 'hooks', 'calendar-invite-gate.py')], {
    input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: root }),
    env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf-8',
  })
  return { code: r.status, err: r.stderr }
}

/** What the gate tells the agent to file, taken from the deny text as an agent would. */
function recipeOf(err: string): { category: string; seconds: number; hash: string; block: string; payload: string } {
  const cmd = /approval-request <agent> (\w+) (\d+) <leiras-fajl> --content-hash ([0-9a-f]{64})/.exec(err)!
  const block = /\[NAPTAR-KAPU OSSZEFOGLALO\][\s\S]*?\[\/NAPTAR-KAPU OSSZEFOGLALO\]/.exec(err)![0]
  const payload = /\(a payload-fajlba pontosan ez\):\n(.*)\n/.exec(err)![1]
  return { category: cmd[1], seconds: Number(cmd[2]), hash: cmd[3], block, payload }
}

async function fileRequest(r: ReturnType<typeof recipeOf>): Promise<string> {
  const { Readable } = await import('node:stream')
  const req: any = Readable.from([Buffer.from(JSON.stringify({
    agent_id: 'marveen', category: r.category, timeout_seconds: r.seconds,
    action_description: `A gazda kérte.\n${r.block}`, content_hash: r.hash, action_payload: r.payload,
  }))])
  req.headers = {}
  const out = { status: 0, body: null as any }
  const res: any = { writeHead(s: number) { out.status = s; return res }, setHeader() {}, end(c?: string) { if (c) out.body = JSON.parse(c) } }
  await routes.tryHandleApprovals({ req, res, path: '/api/approvals', method: 'POST', url: new URL('http://127.0.0.1:3420/api/approvals'), auth: { kind: 'session', user: 'owner' } } as any)
  expect(out.status).toBe(201)
  await vi.waitFor(() => expect(messages().length).toBeGreaterThan(0))
  return out.body.id as string
}

const messages = () => sent.filter((s) => s.method === 'sendMessage')
const buttonsOf = (m: { body: any }) => (m.body.reply_markup?.inline_keyboard?.[0] ?? []) as Array<{ text: string; callback_data: string }>
const theButtons = () => buttonsOf(messages().find((m) => buttonsOf(m).length > 0)!)

/** A press, as the patched plugin records it. */
async function press(data: string, from = OWNER) {
  appendFileSync(join(root, 'approval-callbacks.jsonl'), JSON.stringify({ callback_query_id: `cq${++lineNo}`, data, from_id: from, at: Date.now() }) + '\n')
  return pollApprovalCallbacks(join(root, 'approval-callbacks.jsonl'), String(OWNER), join(root, 'offset.json'))
}

beforeAll(() => {
  // under HOME: the hook path guard refuses the temp root
  root = realpathSync(mkdtempSync(join(homedir(), '.cal-gate-button-')))
  mkdirSync(join(root, 'scripts'), { recursive: true })
  mkdirSync(join(root, 'store'))
  cpSync(REPO_HOOKS, join(root, 'scripts', 'hooks'), { recursive: true })
})
afterAll(() => { db.initDatabase(':memory:'); rmSync(root, { recursive: true, force: true }) })
beforeEach(() => {
  for (const f of ['claudeclaw.db', 'claudeclaw.db-wal', 'claudeclaw.db-shm']) rmSync(join(root, 'store', f), { force: true })
  writeFileSync(join(root, 'store', 'autonomy-config.json'), JSON.stringify({ categories: [{ key: 'calendar_invite', level: 2 }] }))
  db.initDatabase(join(root, 'store', 'claudeclaw.db'))
  sent = []
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    const body = JSON.parse(init?.body ?? '{}')
    sent.push({ method: String(url).split('/').pop()!, body })
    // the Bot API's own limit
    if (typeof body.text === 'string' && body.text.length > 4096) {
      return new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: message is too long' }), { status: 400 })
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 4242 } }), { status: 200 })
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe.each([
  ['a calendar invite', CREATE, INVITE, { ...INVITE, attendeeEmails: ['masik@example.com'] }],
  ['a change of an event', UPDATE, { eventId: 'ev-1', startTime: '2027-01-05T12:00:00+01:00' }, { eventId: 'ev-2', startTime: '2027-01-05T12:00:00+01:00' }],
  ['a Drive share', SHARE, FILE_SHARE, { ...FILE_SHARE, role: 'writer' }],
] as const)('%s: the owner decides with the Telegram button', (_name, tool, input, other) => {
  it('approved: exactly that call passes, once; another call never does', async () => {
    const first = gate(tool, input)
    expect(first.code).toBe(2)
    const id = await fileRequest(recipeOf(first.err))
    expect(gate(tool, input).code).toBe(2) // still pending
    expect(theButtons().map((b) => b.text)).toEqual(['Jóváhagyom', 'Elutasítom'])
    expect((await press(theButtons()[0].callback_data))[0]).toMatchObject({ outcome: 'approved' })
    expect(db.getApproval(id)!.status).toBe('approved')
    expect(gate(tool, other).code).toBe(2)
    expect(gate(tool, input).code).toBe(0)
    expect(gate(tool, input).code).toBe(2) // used up
  })

  it('rejected: the call stays denied', async () => {
    const id = await fileRequest(recipeOf(gate(tool, input).err))
    expect((await press(theButtons()[1].callback_data))[0]).toMatchObject({ outcome: 'rejected' })
    expect(db.getApproval(id)!.status).toBe('rejected')
    expect(gate(tool, input).code).toBe(2)
  })

  it('expired request: the late press decides nothing and the call stays denied', async () => {
    const id = await fileRequest(recipeOf(gate(tool, input).err))
    db.getDb().prepare('UPDATE approvals SET timeout_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 5, id)
    expect((await press(theButtons()[0].callback_data))[0]).toMatchObject({ outcome: 'refused', reason: 'expired' })
    expect(gate(tool, input).code).toBe(2)
  })

  it('an approval older than its 30 minutes, and a stranger\'s press: denied', async () => {
    const id = await fileRequest(recipeOf(gate(tool, input).err))
    expect((await press(theButtons()[0].callback_data, 123456))[0]).toMatchObject({ outcome: 'refused', reason: 'not-owner' })
    expect(gate(tool, input).code).toBe(2)
    await press(theButtons()[0].callback_data)
    db.getDb().prepare('UPDATE approvals SET resolved_at = resolved_at - 1801 WHERE id = ?').run(id)
    expect(gate(tool, input).code).toBe(2)
  })
})

describe('what the owner reads', () => {
  it('the accents of the call are readable in the message, not \\u escapes', async () => {
    await fileRequest(recipeOf(gate(CREATE, { ...INVITE, summary: 'Őszi ügyfél-megbeszélés' }).err))
    const text = messages().map((m) => m.body.text).join('\n')
    expect(text).toContain('Őszi ügyfél-megbeszélés')
    expect(text).not.toContain('\\u00')
  })

  it('a long event still reaches the owner whole, with the buttons on the last message', async () => {
    const description = Array.from({ length: 160 }, (_, i) => `${i}. napirendi pont: áttekintés és döntés`).join('\n')
    const input = { ...INVITE, description }
    const id = await fileRequest(recipeOf(gate(CREATE, input).err))
    await vi.waitFor(() => expect(messages().some((m) => buttonsOf(m).length > 0)).toBe(true))
    expect(messages().every((m) => m.body.text.length <= 4096)).toBe(true)
    const text = messages().map((m) => m.body.text).join('')
    for (const i of [0, 80, 159]) expect(text).toContain(`${i}. napirendi pont: áttekintés és döntés`)
    expect(messages().map((m) => buttonsOf(m).length)).toEqual([...messages().slice(1).map(() => 0), 2])
    await press(theButtons()[0].callback_data)
    expect(db.getApproval(id)!.status).toBe('approved')
    expect(gate(CREATE, input).code).toBe(0)
  })
})

describe('the owner\'s own calendar without guests', () => {
  const PLAIN = { summary: 'Mérés', startTime: INVITE.startTime, endTime: INVITE.endTime }
  it('passes only from the main session, which its launcher names', () => {
    expect(gate(CREATE, PLAIN, { MARVEEN_MAIN_SESSION_ID: 'marveen' }).code).toBe(0)
    expect(gate(CREATE, PLAIN).code).toBe(2)
  })
})
