#!/usr/bin/env node
// PreToolUse hook: a Buffer post goes out only as a post timed for later, or as a draft (BUFFERGATE1217).
//
// Why: Buffer's MCP create_post publishes to a live company page, and its `mode` defaults to addToQueue, so a call
// that merely forgets a field puts the post into the next free slot. shareNow publishes at once. The owner asked for
// timed posts only: each one can then be seen, and stopped, in Buffer before its time.
//
// Parameter names: read 2026-12-17 from https://developers.buffer.com/guides/integrations/mcp.html (a transcription;
// compare with the live server's tools/list before the first use). camelCase, top level, no `input` wrapper.
//
// Rules:
// - create_post and edit_post pass in two forms only:
//     timed: mode=customScheduled, schedulingType=automatic, dueAt with an offset, at least MIN_LEAD_MS ahead;
//     draft: saveToDraft=true (a real boolean), and mode absent, addToQueue or customScheduled.
//   Everything else is denied, a missing mode included. edit_post keeps the stored slot when mode is omitted, but the
//   gate cannot see that slot, so the edit has to restate it.
// - A parameter this file does not know is denied: it may be a new way to publish.
// - delete_post and every post-template write: denied.
// - Read-only tools pass. Any other tool of a Buffer server is denied, uploads and create_idea included.
//
// Which call is a Buffer call: the server segment contains "buffer", in any case (.mcp.json, claude.ai connector,
// plugin), or, whatever the server is called, the tool has one of the names in NAMED_ANYWHERE. Stated limits: on a
// server whose name does not say "buffer" an unknown tool is not recognised, so name the server "buffer"; and the
// GraphQL API or the web page reached without MCP is not covered here (the egress gate and the browser rules are).
//
// A payload this hook cannot read is denied: the matcher only brings calls that look like these.

import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** The matcher both registrations use (templates/settings.json.template, .claude/settings.json); a test pins them. */
export const BUFFER_GATE_MATCHER =
  '^mcp__(.*[Bb][Uu][Ff][Ff][Ee][Rr].*|.*__(([Cc]reate|[Ee]dit|[Dd]elete)[-_]?[Pp]ost|([Cc]reate|[Uu]pdate|[Dd]elete)[-_]?[Pp]ost[-_]?[Tt]emplate))$'

/** Ten minutes: a post due in a few seconds is shareNow under another name, with no time to stop it. */
export const MIN_LEAD_MS = 10 * 60 * 1000

const READ_ONLY = new Set([
  'get_account', 'list_channels', 'get_channel', 'list_posts', 'get_post', 'get_aggregated_post_metrics',
  'list_ideas', 'list_idea_groups', 'list_assets', 'list_post_templates', 'get_post_template',
])

const POST_WRITES = new Set(['create_post', 'edit_post'])
const NAMED_ANYWHERE = new Set([
  ...POST_WRITES, 'delete_post', 'create_post_template', 'update_post_template', 'delete_post_template',
])

const POST_FIELDS = new Set([
  'channelId', 'postId', 'schedulingType', 'mode', 'text', 'dueAt', 'tagIds', 'assets', 'metadata', 'saveToDraft',
  'ideaId', 'draftId',
])

const DRAFT_MODES = new Set(['addToQueue', 'customScheduled'])

/** createPost, create-post and create_post are one tool. */
function canonical(tool) {
  return tool.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/-/g, '_').toLowerCase()
}

function parseName(toolName) {
  const m = /^mcp__(.+)__(.+?)$/s.exec(String(toolName ?? ''))
  return m ? { server: m[1], tool: canonical(m[2]) } : null
}

/** Milliseconds, or null when the text is not a full date and time with an offset, or names a day that is not there. */
export function parseDueAt(value) {
  const m = typeof value === 'string'
    && /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!m) return null
  const day = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  if (day.getUTCMonth() !== +m[2] - 1 || day.getUTCDate() !== +m[3]) return null
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : at
}

/** The facebook-posting server has a delete_post of its own, with post_id; Buffer's requires postId and fails without. */
function isOtherDelete(tool, input) {
  return tool === 'delete_post' && input?.post_id !== undefined && input.postId === undefined
}

function postProblem(input, now) {
  const given = Object.keys(input).filter((k) => input[k] !== undefined)
  const unknown = given.filter((k) => !POST_FIELDS.has(k))
  if (unknown.length) return `unknown parameter ${JSON.stringify(unknown[0]).slice(0, 60)}`

  if (input.saveToDraft === true) {
    return input.mode === undefined || DRAFT_MODES.has(input.mode)
      ? null
      : 'saveToDraft=true together with a mode that publishes'
  }
  if (input.saveToDraft !== undefined && input.saveToDraft !== false) return 'saveToDraft must be true or false'

  if (input.mode === undefined) return 'mode is missing (Buffer would use addToQueue)'
  if (input.mode !== 'customScheduled') return 'mode is not customScheduled'
  if (input.schedulingType !== 'automatic') return 'schedulingType is not automatic'
  const at = parseDueAt(input.dueAt)
  if (at === null) return 'dueAt is missing or is not a date and time with an offset'
  if (at < now + MIN_LEAD_MS) return `dueAt is not at least ${MIN_LEAD_MS / 60000} minutes ahead`
  return null
}

// Returns null when the call may run, or a reason string when it must stop.
export function bufferDecision(toolName, input, now = Date.now()) {
  const name = parseName(toolName)
  if (!name) return /buffer/i.test(String(toolName ?? '')) ? 'unreadable tool name' : null
  const { server, tool } = name
  if (!/buffer/i.test(server) && (!NAMED_ANYWHERE.has(tool) || isOtherDelete(tool, input))) return null
  if (READ_ONLY.has(tool)) return null
  if (POST_WRITES.has(tool)) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return 'no usable input'
    return postProblem(input, now)
  }
  return NAMED_ANYWHERE.has(tool) ? `${tool} is not allowed` : 'a Buffer tool that is not on the read-only list'
}

function main() {
  let reason
  try {
    const payload = JSON.parse(readFileSync(0, 'utf8'))
    if (typeof payload.tool_name !== 'string') throw new Error('no tool name')
    reason = bufferDecision(payload.tool_name, payload.tool_input)
  } catch {
    reason = 'unreadable hook payload'
  }
  if (!reason) process.exit(0)
  process.stderr.write(
    `buffer-post-gate: BLOCKED (${reason}). A post may only be timed (mode=customScheduled, schedulingType=automatic, ` +
      `dueAt like 2027-01-11T08:00:00+01:00, at least ${MIN_LEAD_MS / 60000} minutes ahead) or saved as a draft ` +
      '(saveToDraft=true). Publishing now, queueing, deleting, uploading and templates are the owner\'s own steps in Buffer. ' +
      'Do not look for another way: report it to the main agent.\n',
  )
  process.exit(2)
}

// Real paths on both sides, as in woo-webhook-egress-gate.mjs: a plain compare never matched under a symlink.
export function isInvokedDirectly(argv1 = process.argv[1]) {
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === (argv1 ? realpathSync(argv1) : '')
  } catch {
    return false
  }
}

if (isInvokedDirectly()) {
  // HOOKVERDICT1202: the launcher lets an exit 0 through only with this mark.
  try { (await import('./gate-verdict.mjs')).markGateEntered() } catch { /* no helper, no mark */ }
  main()
}
