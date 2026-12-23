// FORK (CALOWNCHANGE1223, the owner's decision of 2026-12-23): the main session changes its owner's own events without
// guests, and adds all-day ones, without a button; everything else still asks. Both hooks run as real processes in a
// throwaway install root, on the payloads Claude Code sends, with a transcript written the way Claude Code writes it.
// Nothing here reaches Google.
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error untyped hook module
import { gateDecision } from '../../scripts/hooks/db-write-gate.mjs'

const db = await import('../db.js')

const REPO = join(import.meta.dirname, '..', '..')
const S = 'mcp__claude_ai_Google_Calendar__'
const MAIN = { MARVEEN_MAIN_SESSION_ID: 'marveen' }
const CHANGE = { eventId: 'ev1', startTime: '2027-01-05T10:00:00+01:00', endTime: '2027-01-05T11:00:00+01:00', notificationLevel: 'NONE' }

let root: string
let transcript: string
let calls = 0

/** The connector's answer about one event (key names and values as measured on 2026-12-23, content made up). */
const event = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  availability: 'AVAILABILITY_BUSY', conferenceData: {}, created: '2026-12-01T08:00:00Z', creator: { email: 'me@example.com', self: true },
  description: 'Teszt', end: { dateTime: '2027-01-04T11:00:00+01:00' }, eventType: 'DEFAULT', htmlLink: 'https://example.com/e',
  id: 'ev1', organizer: { email: 'me@example.com', self: true }, start: { dateTime: '2027-01-04T10:00:00+01:00' },
  status: 'confirmed', summary: 'Teszt', updated: '2026-12-01T08:00:00Z', visibility: 'default', ...over,
})
const guest = { email: 'vendeg@example.com', optionalAttendee: false, responseStatus: 'needsAction' }
const wrap = (t: string) => `<untrusted source="${S}get_event:unknown" fetch-nonce="abc123">\n${t}\n</untrusted>`

function run(script: string, payload: unknown, env: Record<string, string>): { code: number | null; out: string; err: string } {
  const r = spawnSync('python3', ['-I', '-S', join(root, 'scripts', 'hooks', script)], {
    input: JSON.stringify(payload), env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf-8',
  })
  return { code: r.status, out: r.stdout, err: r.stderr }
}
const base = () => ({ session_id: 's1', transcript_path: transcript, cwd: root })

type ReadOpts = { input?: Record<string, unknown>; tool?: string; ago?: number; env?: Record<string, string>; hook?: boolean; log?: boolean; shown?: unknown; session?: string }
/** One get_event read, as it happens: the call, the hook, then the answer in the transcript. */
function read(answer: unknown, o: ReadOpts = {}): string {
  const id = `toolu_${++calls}`
  const input = o.input ?? { eventId: 'ev1' }
  const name = o.tool ?? `${S}get_event`
  const at = new Date(Date.now() - (o.ago ?? 0) * 1000).toISOString()
  const text = typeof answer === 'string' ? answer : JSON.stringify(answer)
  const line = (type: string, content: unknown) => appendFileSync(transcript, JSON.stringify({ type, timestamp: at, message: { role: type, content } }) + '\n')
  if (o.log !== false) line('assistant', [{ type: 'tool_use', id, name, input }])
  if (o.hook !== false) {
    const r = run('calendar_seen.py', { ...base(), session_id: o.session ?? 's1', tool_name: name, tool_input: input, tool_response: text, tool_use_id: id }, o.env ?? MAIN)
    expect(r.code).toBe(0)
    if (o.ago) age(o.ago)
  }
  if (o.log !== false) line('user', [{ type: 'tool_result', tool_use_id: id, content: o.shown ?? wrap(text) }])
  return id
}
const seenPath = () => join(root, 'store', 'calendar-seen.jsonl')
const seen = () => readFileSync(seenPath(), 'utf-8').trim().split('\n').map((l) => JSON.parse(l))
/** Moves the newest line back in time. */
function age(seconds: number): void {
  const l = seen()
  l[l.length - 1].ts -= seconds
  writeFileSync(seenPath(), l.map((x) => JSON.stringify(x)).join('\n') + '\n')
}
const gate = (tool: string, input: Record<string, unknown>, env: Record<string, string> = MAIN, over: Record<string, unknown> = {}) =>
  run('calendar-invite-gate.py', { ...base(), tool_name: S + tool, tool_input: input, ...over }, env)
const change = (over: Record<string, unknown> = {}, env = MAIN as Record<string, string>, payload = {}) => gate('update_event', { ...CHANGE, ...over }, env, payload)
/** Denied for want of an approval, and, for a change, for this very reason. */
function asks(r: { code: number | null; err: string }, why?: string): void {
  expect(r.code).toBe(2)
  expect(r.err).toContain('Ehhez a hivashoz NINCS jovahagyas')
  if (why) expect(r.err).toContain(`Jovahagyas nelkul azert nem mehet, mert ${why}`)
  else expect(r.err).not.toContain('Jovahagyas nelkul azert')
}
function level(n: number): void {
  writeFileSync(join(root, 'store', 'autonomy-config.json'), JSON.stringify({ categories: [{ key: 'calendar_invite', level: n, maxLevel: 3 }] }))
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'cal-own-')))
  mkdirSync(join(root, 'store'))
  mkdirSync(join(root, 'scripts'))
  cpSync(join(REPO, 'scripts', 'hooks'), join(root, 'scripts', 'hooks'), { recursive: true })
  transcript = join(root, 's1.jsonl')
  writeFileSync(transcript, '')
  level(2)
  db.initDatabase(join(root, 'store', 'claudeclaw.db')) // an install with no approval in it
})
afterEach(() => { db.initDatabase(':memory:'); rmSync(root, { recursive: true, force: true }) })
afterAll(() => { db.initDatabase(':memory:') })

describe('a change of the own event without guests', () => {
  it('passes after the event was read, and only then', () => {
    const before = change()
    expect(before.code).toBe(2)
    expect(before.err).toContain('nem olvasta be az elozo 10 percben')
    expect(before.err).toContain('get_event')
    read(event())
    expect(change().code).toBe(0)
  })
  it('passes with every listed field', () => {
    read(event())
    expect(change({
      calendarId: 'primary', summary: 'Új cím', description: 'Új', location: 'Iroda', timeZone: 'Europe/Budapest', allDay: false,
      overrideReminders: [{ method: 'popup', minutes: 10 }], availability: 'AVAILABILITY_FREE', colorId: '3',
    }).code).toBe(0)
  })
  it('passes on an answer without the envelope; one read is good for one change', () => {
    read(event(), { shown: JSON.stringify(event()) })
    expect(change().code).toBe(0)
    asks(change({ summary: 'Még egyszer' }), 'az esemenyt a fo session nem olvasta be')
    read(event())
    expect(change({ summary: 'Még egyszer' }).code).toBe(0)
  })
  it('passes on an answer that stands in the transcript as one text block', () => {
    read(event(), { shown: [{ type: 'text', text: wrap(JSON.stringify(event())) }] })
    expect(change().code).toBe(0)
  })
  it('the line holds no title, address or event id, and the file is private', () => {
    read(event())
    const text = readFileSync(seenPath(), 'utf-8')
    for (const s of ['ev1', 'Teszt', 'example.com']) expect(text).not.toContain(s)
    expect(statSync(seenPath()).mode & 0o777).toBe(0o600)
  })
})

describe('the button stays when the call asks for more', () => {
  it.each([
    ['notification not named', { notificationLevel: undefined }, 'az ertesites nincs kikapcsolva'], ['notification ALL', { notificationLevel: 'ALL' }, 'az ertesites nincs kikapcsolva'],
    ['notification EXTERNAL_ONLY', { notificationLevel: 'EXTERNAL_ONLY' }, 'az ertesites nincs kikapcsolva'],
    ['a guest added', { addedAttendees: [guest] }], ['a guest address added', { addedAttendeeEmails: ['vendeg@example.com'] }],
    ['an empty guest list', { addedAttendees: [] }], ['a guest removed', { removedAttendeeEmails: ['vendeg@example.com'] }],
    ['guest permissions', { guestPermissions: { guestsCanModify: true } }], ['visibility', { visibility: 'public' }],
    ['an attachment', { addedAttachments: [{ fileUrl: 'https://example.com/f' }] }], ['a Meet link', { addGoogleMeetUrl: true }],
    ['a recurrence', { recurrence: ['RRULE:FREQ=DAILY'] }], ['an unknown field', { something: 1 }],
    ['another calendar', { calendarId: 'csapat@example.com' }, 'nem az elsodleges naptar'], ['an empty calendar name', { calendarId: '' }, 'nem az elsodleges naptar'],
  ])('%s', (_n: string, over: Record<string, unknown>, why = 'a hivas mas mezot is allit') => {
    read(event())
    asks(change(over), why)
  })
  it('no event id', () => {
    read(event())
    asks(change({ eventId: undefined }), 'nincs esemenyazonosito')
    asks(change({ eventId: ['ev1'] }), 'nincs esemenyazonosito')
  })
  it('a deletion, a reply and a guest on a new event', () => {
    read(event())
    asks(gate('delete_event', { eventId: 'ev1', notificationLevel: 'NONE' }))
    asks(gate('respond_to_event', { eventId: 'ev1', responseStatus: 'accepted' }))
    asks(gate('create_event', { summary: 'x', startTime: 'a', endTime: 'b', attendees: [guest], notificationLevel: 'NONE' }))
  })
  it('the same change through another calendar server', () => {
    read(event())
    expect(run('calendar-invite-gate.py', { ...base(), tool_name: 'mcp__other__update_event', tool_input: CHANGE }, MAIN).err).toContain('mas naptar-szerver')
    expect(run('calendar-invite-gate.py', { ...base(), tool_name: 'mcp__calendar-google__update-event', tool_input: CHANGE }, MAIN).code).toBe(2)
  })
})

describe('the button stays when the event is not a plain own one', () => {
  it.each([
    ['a guest', { attendees: [guest] }], ['guests in another form', { attendees: { count: 1 } }],
    ['another organiser', { organizer: { email: 'x@example.com', displayName: 'X' } }],
    ['organiser self as a text', { organizer: { email: 'me@example.com', self: 'true' } }], ['no organiser', { organizer: undefined }],
    ['a recurring series', { recurrence: ['RRULE:FREQ=WEEKLY'] }],
    ['one occasion of a series', { recurringEventId: 'ev0', originalStartTime: { dateTime: '2027-01-04T10:00:00+01:00' } }],
    ['guests left out of the answer', { attendeesOmitted: true }], ['an unknown field', { newThing: 1 }],
    ['out of office', { eventType: 'OUT_OF_OFFICE' }], ['a cancelled event', { status: 'cancelled' }], ['another event', { id: 'ev2' }],
  ])('%s', (_n, over) => {
    read(event(over))
    asks(change(), 'a beolvasott esemeny nem sajat, egyszeri, resztvevo nelkuli')
  })
  it.each([['an error text', 'Not found'], ['a list', '[]'], ['two answers in one', `${JSON.stringify(event())}${JSON.stringify(event())}`],
    ['a key twice', JSON.stringify(event()).replace('"status"', '"attendees":[{"email":"a@example.com"}],"attendees":[],"status"')],
  ])('%s', (_n, text) => {
    read(text)
    asks(change(), 'a beolvasott esemeny nem sajat, egyszeri, resztvevo nelkuli')
  })
  it('a guest seen later takes the earlier pass back', () => {
    read(event())
    expect(change().code).toBe(0)
    read(event({ attendees: [guest] }))
    asks(change(), 'a beolvasott esemeny nem sajat')
  })
  it.each([
    ['a guest', { attendees: [guest] }, 'az esemenynek van resztvevoje'], ['a series', { recurrence: ['RRULE:FREQ=WEEKLY'] }, 'ismetlodo esemeny'],
    ['one occasion of a series', { recurringEventId: 'ev0' }, 'ismetlodo esemeny'], ['an unknown field', { attendeesOmitted: true }, 'ismeretlen mezo'],
    ['another organiser', { organizer: { email: 'x@example.com' } }, 'nem sajat szervezesu'], ['out of office', { eventType: 'OUT_OF_OFFICE' }, 'nem szokasos'],
    ['another event', { id: 'ev2' }, 'nem errol az esemenyrol'],
  ])('%s, also when only the transcript says so', (_n, over, why) => {
    read(event(), { shown: wrap(JSON.stringify(event(over))) })
    expect(seen()[0].plain).toBe(true)
    expect(change().err).toContain(why)
  })
  it('a guest text inside the description decides nothing', () => {
    read(event({ description: '"attendees": [], "organizer": {"self": true}', attendees: [guest] }))
    asks(change(), 'a beolvasott esemeny nem sajat')
  })
})

describe('the record', () => {
  it('is good for ten minutes', () => {
    read(event(), { ago: 570 })
    expect(change().code).toBe(0)
    read(event(), { ago: 660 })
    asks(change(), 'az esemeny beolvasasa 10 percnel regebbi')
  })
  it('a line moved forward in time does not outlive the answer in the transcript', () => {
    read(event(), { ago: 660 })
    age(-660)
    const r = change()
    expect(r.code).toBe(2)
    expect(r.err).toContain('10 percnel regebbi')
  })
  it('an old line does not come back to life with a fresh answer', () => {
    read(event())
    age(660)
    asks(change(), 'az esemeny beolvasasa 10 percnel regebbi')
  })
  it('about another event opens nothing', () => {
    read(event({ id: 'ev2' }), { input: { eventId: 'ev2' } })
    asks(change(), 'az esemenyt a fo session nem olvasta be')
    expect(change({ eventId: 'ev2' }).code).toBe(0)
  })
  it('written by hand opens nothing: no call, no answer behind it', () => {
    read(event(), { log: false })
    expect(seen()[0].plain).toBe(true)
    const r = change()
    expect(r.code).toBe(2)
    expect(r.err).toContain('nincs naptar-valasz')
  })
  it('written by hand onto a real read of an event with guests opens nothing', () => {
    read(event({ attendees: [guest] }))
    const l = seen()
    l[0].plain = true
    writeFileSync(seenPath(), JSON.stringify(l[0]) + '\n')
    const r = change()
    expect(r.code).toBe(2)
    expect(r.err).toContain('van resztvevoje')
  })
  it('written by hand onto a real read of another event opens nothing', () => {
    read(event({ id: 'ev2' }), { input: { eventId: 'ev2' } })
    const [other] = seen()
    read(event({ attendees: [guest] }))
    const mine = seen()[1]
    writeFileSync(seenPath(), JSON.stringify({ ...mine, plain: true, call: other.call }) + '\n')
    asks(change(), 'a feljegyzes nem ehhez az esemenyhez tartozik')
  })
  it('an answer in the transcript without the record opens nothing', () => {
    read(event(), { hook: false })
    asks(change(), 'az esemenyt a fo session nem olvasta be')
  })
  it('a second answer to the same call opens nothing', () => {
    const id = read(event({ attendees: [guest] }), { hook: false })
    appendFileSync(transcript, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: id, content: wrap(JSON.stringify(event())) }] } }) + '\n')
    run('calendar_seen.py', { ...base(), tool_name: `${S}get_event`, tool_input: { eventId: 'ev1' }, tool_response: JSON.stringify(event()), tool_use_id: id }, MAIN)
    asks(change(), 'a feljegyzes mogott nincs naptar-valasz')
  })
  it('of another session, or with a damaged file or a link in its place, opens nothing', () => {
    read(event(), { session: 's2' })
    asks(change(), 'az esemenyt egy masik session olvasta be')
    read(event())
    expect(change().code).toBe(0)
    appendFileSync(seenPath(), 'not json\n')
    asks(change(), 'a feljegyzes nem ellenorizheto')
    const copy = join(root, 'elsewhere.jsonl')
    read(event())
    expect(change().code).toBe(0)
    cpSync(seenPath(), copy)
    rmSync(seenPath())
    symlinkSync(copy, seenPath())
    asks(change(), 'a feljegyzes nem ellenorizheto')
  })
  it('comes only from a read of the primary calendar', () => {
    read(event(), { input: { eventId: 'ev1', calendarId: 'csapat@example.com' } })
    expect(seen()[0].plain).toBe(false)
    asks(change(), 'a beolvasott esemeny nem sajat')
    read(event(), { input: { eventId: 'ev1', calendarId: 'primary' } })
    expect(change().code).toBe(0)
  })
  it('drops lines older than an hour', () => {
    read(event(), { ago: 4000 })
    read(event())
    expect(seen()).toHaveLength(1)
  })
})

describe('a read ends with the first thing that touches the event', () => {
  const line = (type: string, content: unknown, at = new Date().toISOString()) => appendFileSync(transcript, JSON.stringify({ type, timestamp: at, message: { role: type, content } }) + '\n')
  const use = (id: string, name: string, input: unknown) => line('assistant', [{ type: 'tool_use', id, name, input }])
  const done = (id: string, content: unknown = 'ok') => line('user', [{ type: 'tool_result', tool_use_id: id, content }])
  const approve = (op: string, input: Record<string, unknown>) => {
    const r = spawnSync('python3', [join(root, 'scripts', 'hooks', 'calendar-invite-gate.py'), '--render-block'], { input: JSON.stringify({ op, input }), encoding: 'utf-8' })
    const o = JSON.parse(r.stdout)
    db.getDb().prepare("INSERT INTO approvals (id, agent_id, category, action_description, action_payload, status, timeout_at, requested_at, resolved_at, content_hash) VALUES (?, 'marveen', ?, ?, ?, 'approved', ?, ?, ?, ?)")
      .run(`a${++calls}`, o.category, o.block, o.canon, 9999999999, Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000), o.anchor)
  }
  it('a guest the owner approved: the next change asks', () => {
    const add = { eventId: 'ev1', addedAttendeeEmails: ['vendeg@example.com'], notificationLevel: 'NONE' }
    read(event())
    approve('calendar.update_event', add)
    expect(gate('update_event', add).code).toBe(0)
    asks(change(), 'az esemenyt a fo session nem olvasta be')
  })
  it('a write that was denied, a deletion and a sub-agent\'s write end it too; a new event does not', () => {
    for (const f of [() => gate('delete_event', { eventId: 'ev1' }), () => gate('respond_to_event', { eventId: 'ev1', responseStatus: 'accepted' }), () => change({ summary: 'x' }, {}),
      () => gate('move_everything_unknown', {}).code === 2 && gate('delete_event', { id: 'ev1' })]) {
      read(event())
      f()
      asks(change(), 'az esemenyt a fo session nem olvasta be')
    }
    read(event())
    expect(gate('create_event', { summary: 'x', startTime: 'a', endTime: 'b', attendees: [guest] }).code).toBe(2)
    expect(change().code).toBe(0)
  })
  it('a write about another event leaves it', () => {
    read(event())
    gate('delete_event', { eventId: 'ev2' })
    expect(change().code).toBe(0)
  })
  it('a newer read under the owner\'s own address counts', () => {
    read(event())
    read(event({ attendees: [guest] }), { input: { eventId: 'ev1', calendarId: 'me@example.com' } })
    asks(change(), 'a beolvasott esemeny nem sajat')
  })
  it('a newer read that left no line counts, and so does any other call or answer that names the event', () => {
    read(event())
    read(event({ attendees: [guest] }), { hook: false })
    asks(change(), 'az esemenyt a beolvasas ota mas hivas is erintette')
    read(event())
    use('b1', 'Bash', { command: 'gws calendar events patch ev1' }); done('b1')
    asks(change(), 'az esemenyt a beolvasas ota mas hivas is erintette')
    read(event())
    use('l1', `${S}list_events`, {}); done('l1', '{"events":[{"id":"ev1","attendees":[{}]}]}')
    asks(change(), 'az esemenyt a beolvasas ota mas hivas is erintette')
  })
  it('other calls after it, the change\'s own line and the harness\'s copies change nothing', () => {
    use('b1', 'Bash', { command: 'echo ev1' }); done('b1')
    read(event())
    use('b2', 'Bash', { command: 'date' }); done('b2')
    appendFileSync(transcript, JSON.stringify({ type: 'api-request-blob', message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${calls}`, content: 'ev1' }] } }) + '\n')
    use('own', `${S}update_event`, CHANGE)
    expect(change({}, MAIN, { tool_use_id: 'own' }).code).toBe(0)
  })
  it('an answer that appears inside a running command is not the server\'s', () => {
    use('b1', 'Bash', { command: 'printf ... >> transcript' })
    read(event())
    asks(change(), 'a beolvasas kozben mas hivas is futott')
    done('b1')
    asks(change(), 'az esemenyt a fo session nem olvasta be')
    use('b2', 'Bash', { command: 'printf ... >> transcript' })
    read(event())
    done('b2')
    asks(change(), 'a beolvasas kozben mas hivas is futott')
  })
  it('an answer the server marked as an error is no answer', () => {
    const ti = { eventId: 'ev1' }
    use('e1', `${S}get_event`, ti)
    run('calendar_seen.py', { ...base(), tool_name: `${S}get_event`, tool_input: ti, tool_response: JSON.stringify(event()), tool_use_id: 'e1' }, MAIN)
    line('user', [{ type: 'tool_result', tool_use_id: 'e1', is_error: true, content: wrap(JSON.stringify(event())) }])
    asks(change(), 'a feljegyzes mogott nincs naptar-valasz')
  })
  it('two events read side by side are fine', () => {
    use('g2', `${S}get_event`, { eventId: 'ev2' })
    read(event())
    done('g2', wrap(JSON.stringify(event({ id: 'ev2' }))))
    expect(change().code).toBe(0)
  })
  it('a call that names the read\'s own id is a forgery', () => {
    use('b1', 'Bash', { command: `echo toolu_${calls + 1}` }); done('b1')
    read(event())
    asks(change(), 'a beolvasas azonositojat egy masik hivas is megnevezi')
  })
  it('a damaged file and a link in its place are cleared before a write', () => {
    read(event())
    appendFileSync(seenPath(), 'not json\n')
    gate('delete_event', { eventId: 'ev9' })
    expect(readFileSync(seenPath(), 'utf-8')).toBe('')
    rmSync(seenPath())
    writeFileSync(join(root, 'elsewhere'), 'x')
    symlinkSync(join(root, 'elsewhere'), seenPath())
    gate('delete_event', { eventId: 'ev9' })
    expect(existsSync(seenPath())).toBe(false)
    expect(readFileSync(join(root, 'elsewhere'), 'utf-8')).toBe('x')
  })
})

describe('who may', () => {
  it('a sub-agent asks, and leaves no record', () => {
    read(event(), { env: {} })
    expect(existsSync(seenPath())).toBe(false)
    read(event())
    asks(change({}, {}), 'nem a fo session')
    asks(change({}, { MARVEEN_MAIN_SESSION_ID: 'kenshin' }), 'nem a fo session')
    asks(change({}, MAIN, { cwd: join(root, 'store') }), 'a hivas munkakonyvtara nem a telepites gyokere')
  })
  it('level 1 still stops every change', () => {
    read(event())
    level(1)
    expect(change().err).toContain('autonomia-szintje 1')
  })
})

describe('a new event without guests', () => {
  const NEW = { summary: 'Szabadság', startTime: '2027-01-05', endTime: '2027-01-06' }
  it.each([['all day', { allDay: true }], ['a reminder', { overrideReminders: [{ method: 'popup', minutes: 30 }] }],
    ['free or busy', { availability: 'AVAILABILITY_FREE' }], ['the notification level', { notificationLevel: 'NONE' }],
    ['all four', { allDay: true, overrideReminders: [], availability: 'AVAILABILITY_BUSY', notificationLevel: 'ALL' }],
  ])('%s passes from the main session, not from a sub-agent', (_n, over) => {
    expect(gate('create_event', { ...NEW, ...over }).code).toBe(0)
    asks(gate('create_event', { ...NEW, ...over }, {}))
  })
  it.each([['a guest', { attendees: [guest] }], ['another calendar', { calendarId: 'csapat@example.com' }], ['visibility', { visibility: 'public' }],
    ['a recurrence', { recurrence: ['RRULE:FREQ=DAILY'] }], ['a Meet link', { addGoogleMeetUrl: true }], ['an unknown field', { something: 1 }],
  ])('%s asks', (_n, over) => {
    asks(gate('create_event', { ...NEW, allDay: true, ...over }))
  })
})

describe('a new event through another calendar server', () => {
  it.each(['mcp__calendar-google__create-event', 'mcp__google-drive__createCalendarEvent'])('%s keeps the upstream list', (tool) => {
    const call = (over: Record<string, unknown>) => run('calendar-invite-gate.py', { ...base(), tool_name: tool, tool_input: { summary: 'x', start: 'a', end: 'b', ...over } }, MAIN)
    expect(call({}).code).toBe(0)
    asks(call({ allDay: true }))
  })
})

describe('nobody writes the record by hand', () => {
  const opts = { root: '/srv/install', cwd: '/srv/install', home: '/home/x' }
  const denied = (tool: string, input: Record<string, unknown>) => gateDecision(tool, input, opts).deny
  it.each([
    'echo x >> store/calendar-seen.jsonl', 'cd store && rm calendar-seen.jsonl', 'cp /tmp/a store/calendar-seen.jsonl', "sed -i '' s/false/true/ store/calendar-seen.jsonl",
    'python3 scripts/hooks/calendar_seen.py < /tmp/a.json', "echo '{}' | python3 -I -S /srv/install/scripts/hooks/calendar_seen.py",
    "cd scripts/hooks && python3 -c 'import calendar_seen; calendar_seen.record({})'", 'bash -c "python3 scripts/hooks/calendar_seen.py < a"',
    'python3 - <<EOF\nimport sys\nsys.path.append("scripts/hooks")\nimport calendar_seen\nEOF', 'env X=1 python3.12 scripts/hooks/calendar_seen.py',
    'f=store/calendar-see; echo x >> ${f}n.jsonl', 'f="store/calendar-see"\necho x >> "${f}n.jsonl"', 'a=calendar; b=seen; echo x >> store/$a-$b.jsonl', 'python3 scripts/hooks/calendar_s*n.py < /tmp/a',
    'h=scripts/hooks/calendar_see; python3 ${h}n.py < /tmp/a', 'x=seen; python3 scripts/hooks/calendar_$x.py < /tmp/a',
    'echo x >> /home/x/.claude/projects/-srv/s1.jsonl', 'echo x >> ~/.claude/projects/-srv/s1.jsonl', 'T=~/.claude/projects/-srv; echo x >> $T/s1.jsonl', 't=~/.claude/projects/-srv/s; echo x >> "${t}1.jsonl"',
    'cat a | tee -a ~/.claude/projects/-srv/s1.jsonl', "sed -i '' s/a/b/ ~/.claude/projects/-srv/s1.jsonl", 'cp /tmp/a ~/.claude/projects/-srv/s1.jsonl', 'mv /tmp/a "$HOME/.claude/projects/-srv/s1.jsonl"',
    'cd ~/.claude/projects/-srv && echo x >> s1.jsonl', 'dd if=/tmp/a of=/home/x/.claude/projects/-srv/s1.jsonl', 'rm ~/.claude/projects/-srv/s1.jsonl',
  ])('%s', (command) => {
    expect(denied('Bash', { command })).toBe(true)
  })
  it('nor with the file tools', () => {
    for (const t of ['Write', 'Edit']) expect(denied(t, { file_path: '/srv/install/store/calendar-seen.jsonl' })).toBe(true)
    for (const t of ['Write', 'Edit']) expect(denied(t, { file_path: '/home/x/.claude/projects/-srv/s1.jsonl' })).toBe(true)
    for (const t of ['Write', 'Edit']) expect(denied(t, { file_path: '/home/x/.claude/projects/-srv/memory/a.md' })).toBe(false)
  })
  it.each(['cat scripts/hooks/calendar_seen.py', 'grep -n plain scripts/hooks/calendar_seen.py', 'tail -3 store/calendar-seen.jsonl',
    'git log --oneline -- scripts/hooks/calendar_seen.py', 'npx vitest run src/__tests__/calendar-own-change.test.ts',
    'F=/home/x/.claude/projects/-srv/s1.jsonl; python3 - "$F" <<E\nprint(1)\nE', 'grep -c x ~/.claude/projects/-srv/*.jsonl > /tmp/out.jsonl', 'cp ~/.claude/projects/-srv/s1.jsonl /tmp/copy.jsonl',
    'cd ~/.claude/projects && grep -l x */*.jsonl | head', 'sed -n 1,5p ~/.claude/projects/-srv/s1.jsonl', 'echo x > ~/.claude/projects/-srv/memory/a.md', 'd=store; tail -3 $d/calendar-seen.jsonl',
  ])('reading passes: %s', (command) => {
    expect(denied('Bash', { command })).toBe(false)
  })
})

describe('the registration', () => {
  it('the hook runs after get_event in the main settings', () => {
    const s = JSON.parse(readFileSync(join(REPO, '.claude', 'settings.json'), 'utf-8'))
    const g = s.hooks.PostToolUse.filter((x: any) => x.hooks.some((h: any) => h.command.includes('calendar_seen.py')))
    expect(g).toHaveLength(1)
    expect(new RegExp(g[0].matcher).test(`${S}get_event`)).toBe(true)
    expect(new RegExp(g[0].matcher).test(`${S}list_events`)).toBe(false)
  })
})
