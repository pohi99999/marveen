// Run: npx vitest run scripts/__tests__/buffer-post-gate.test.mjs
import { describe, test } from 'vitest'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUFFER_GATE_MATCHER, MIN_LEAD_MS, bufferDecision, parseDueAt } from '../hooks/buffer-post-gate.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const GATE = join(ROOT, 'scripts', 'hooks', 'buffer-post-gate.mjs')
const NOW = Date.parse('2026-12-21T07:00:00Z')
const TIMED = {
  channelId: 'c1', text: 'Jó reggelt!', mode: 'customScheduled', schedulingType: 'automatic', dueAt: '2026-12-22T08:00:00+01:00',
}
const create = (change, tool = 'mcp__buffer__create_post') => {
  const input = { ...TIMED, ...change }
  for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k]
  return bufferDecision(tool, input, NOW)
}
const run = (input, gate = GATE) => spawnSync('node', [gate], { input, encoding: 'utf8' })
const call = (tool_name, tool_input) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input })

describe('create_post', () => {
  test('a post timed for later passes', () => {
    assert.equal(create({}), null)
    assert.equal(create({ dueAt: '2026-12-22T07:00:00.000Z' }), null)
    assert.equal(create({ saveToDraft: false, tagIds: ['t'], assets: [], metadata: {}, ideaId: 'i', draftId: 'd' }), null)
  })

  test('every other mode is denied, the missing one too', () => {
    for (const mode of ['shareNow', 'shareNext', 'addToQueue', 'recommendedTime', 'CustomScheduled', 'customscheduled', '', null, 1, ['customScheduled']]) {
      assert.match(create({ mode }) ?? 'PASSED', /mode is not customScheduled/, String(mode))
    }
    assert.match(create({ mode: undefined }) ?? 'PASSED', /mode is missing/)
  })

  test('only automatic publishing', () => {
    for (const schedulingType of ['notification', undefined, null, 'Automatic']) {
      assert.match(create({ schedulingType }) ?? 'PASSED', /schedulingType/, String(schedulingType))
    }
  })

  test('dueAt must be there, readable and ahead', () => {
    for (const dueAt of [undefined, null, '', 'tomorrow', '2026-12-22', '2026-12-22T08:00:00', '2027-02-30T08:00:00Z', '2026-13-01T08:00:00Z', 1798000000000]) {
      assert.match(create({ dueAt }) ?? 'PASSED', /dueAt is missing or is not/, String(dueAt))
    }
    for (const dueAt of ['2026-12-21T06:59:00Z', '2026-12-21T07:00:00Z', '2026-12-21T07:09:59Z', '2026-12-21T08:05:00+01:00']) {
      assert.match(create({ dueAt }) ?? 'PASSED', /minutes ahead/, dueAt)
    }
    assert.equal(create({ dueAt: new Date(NOW + MIN_LEAD_MS).toISOString() }), null)
  })

  test('a draft passes without a time, but not with a mode that publishes', () => {
    for (const mode of [undefined, 'addToQueue', 'customScheduled']) {
      assert.equal(create({ saveToDraft: true, mode, dueAt: undefined, schedulingType: undefined }), null, String(mode))
    }
    for (const mode of ['shareNow', 'shareNext', 'somethingNew', null]) {
      assert.match(create({ saveToDraft: true, mode }) ?? 'PASSED', /saveToDraft=true together/, String(mode))
    }
    for (const saveToDraft of ['true', 1, null, {}]) {
      assert.match(create({ saveToDraft, mode: undefined }) ?? 'PASSED', /saveToDraft must be/, String(saveToDraft))
    }
  })

  test('a parameter nobody has looked at is denied', () => {
    assert.match(create({ publishNow: true }) ?? 'PASSED', /unknown parameter "publishNow"/)
    assert.match(bufferDecision('mcp__buffer__create_post', { input: TIMED }, NOW) ?? 'PASSED', /unknown parameter "input"/)
    for (const input of [undefined, null, 'text', [TIMED]]) {
      assert.match(bufferDecision('mcp__buffer__create_post', input, NOW) ?? 'PASSED', /no usable input/)
    }
  })
})

test('edit_post follows the same rule: an edit restates the time', () => {
  const edit = (input) => bufferDecision('mcp__buffer__edit_post', { postId: 'p1', ...input }, NOW)
  assert.equal(edit({ text: 'x', mode: 'customScheduled', schedulingType: 'automatic', dueAt: TIMED.dueAt }), null)
  assert.equal(edit({ saveToDraft: true }), null)
  assert.match(edit({ text: 'x' }) ?? 'PASSED', /mode is missing/)
  assert.match(edit({ mode: 'shareNow' }) ?? 'PASSED', /mode is not/)
})

describe('the other tools', () => {
  const SERVERS = ['buffer', 'Buffer', 'claude_ai_Buffer', 'plugin_social_buffer', 'my-BUFFER-2']
  const READS = ['get_account', 'list_channels', 'get_channel', 'list_posts', 'get_post', 'get_aggregated_post_metrics',
    'list_ideas', 'list_idea_groups', 'list_assets', 'list_post_templates', 'get_post_template']

  test('reads pass on every spelling of the server', () => {
    for (const s of SERVERS) for (const t of READS) assert.equal(bufferDecision(`mcp__${s}__${t}`, {}, NOW), null, `${s} ${t}`)
  })

  test('deletes, templates, uploads, ideas and unknown tools are denied', () => {
    const denied = ['delete_post', 'create_post_template', 'update_post_template', 'delete_post_template', 'upload_asset',
      'upload_client_file', 'create_idea', 'execute_mutation', 'publish_post', 'list_posts_and_publish', 'authenticate']
    for (const s of SERVERS) for (const t of denied) assert.notEqual(bufferDecision(`mcp__${s}__${t}`, TIMED, NOW), null, `${s} ${t}`)
  })

  test('the post tools are held on a server called anything, in any spelling', () => {
    for (const t of ['create_post', 'create-post', 'createPost', 'edit_post', 'editPost']) {
      assert.notEqual(bufferDecision(`mcp__social__${t}`, { ...TIMED, mode: 'shareNow' }, NOW), null, t)
      assert.equal(bufferDecision(`mcp__social__${t}`, TIMED, NOW), null, t)
    }
    for (const t of ['delete_post', 'deletePost', 'delete_post_template', 'update-post-template']) {
      assert.notEqual(bufferDecision(`mcp__7f3a__${t}`, {}, NOW), null, t)
    }
  })

  test('the Facebook server keeps its own delete_post; Buffer under another name does not get through that way', () => {
    assert.equal(bufferDecision('mcp__facebook-posting__delete_post', { post_id: '1_2' }, NOW), null)
    assert.notEqual(bufferDecision('mcp__social__delete_post', { postId: 'p' }, NOW), null)
    assert.notEqual(bufferDecision('mcp__social__delete_post', { postId: 'p', post_id: 'p' }, NOW), null)
    assert.notEqual(bufferDecision('mcp__buffer__delete_post', { post_id: 'p' }, NOW), null)
  })

  test('a tool of another server is none of this gate\'s business', () => {
    for (const t of ['mcp__github__create_branch', 'mcp__x__list_posts', 'mcp__x__update_post', 'mcp__x__upload_asset', 'mcp__x__get_buffer', 'Bash']) {
      assert.equal(bufferDecision(t, {}, NOW), null, t)
    }
  })
})

test('parseDueAt reads the offset', () => {
  assert.equal(parseDueAt('2026-12-22T08:00:00+01:00'), Date.parse('2026-12-22T07:00:00Z'))
})

describe('as a process', () => {
  const later = new Date(Date.now() + 86400000).toISOString()

  test('exit 0 for a timed post, 2 with the reason for a post right now', () => {
    const ok = run(call('mcp__buffer__create_post', { ...TIMED, dueAt: later }))
    assert.equal(ok.status, 0, ok.stderr)
    const now = run(call('mcp__claude_ai_Buffer__create_post', { channelId: 'c', mode: 'shareNow', schedulingType: 'automatic', text: 'TITKOS SZOVEG' }))
    assert.equal(now.status, 2)
    assert.match(now.stderr, /buffer-post-gate: BLOCKED \(mode is not customScheduled\)/)
    assert.doesNotMatch(now.stderr, /TITKOS/)
  })

  test('a payload that cannot be read is denied', () => {
    for (const bad of ['', 'not json', 'null', '{}', '[]']) assert.equal(run(bad).status, 2, bad)
  })

  test('it also runs when it is reached through a symlink', () => {
    const link = join(mkdtempSync(join(tmpdir(), 'bufgate-')), 'scripts')
    symlinkSync(join(ROOT, 'scripts'), link)
    assert.equal(run(call('mcp__buffer__delete_post', { postId: 'p' }), join(link, 'hooks', 'buffer-post-gate.mjs')).status, 2)
  })
})

describe('registration', () => {
  const entries = (text) => JSON.parse(text).hooks.PreToolUse.filter((e) => JSON.stringify(e).includes('buffer-post-gate.mjs'))
  const FILES = ['.claude/settings.json', 'templates/settings.json.template']

  test('the main agent and every sub-agent get it, with this matcher, fail-closed', () => {
    for (const f of FILES) {
      const found = entries(readFileSync(join(ROOT, f), 'utf8'))
      assert.equal(found.length, 1, f)
      assert.equal(found[0].matcher, BUFFER_GATE_MATCHER, f)
      assert.match(found[0].hooks[0].command, /gate=buffer-post-gate\.mjs mark/, f)
      assert.match(found[0].hooks[0].command, /governance-kapu \(fail-closed\)/, f)
      // The shell not starting, and the hook timeout firing first, are outside what the command itself can catch.
      assert.deepEqual(found[0].hooks.map((h) => h.onFailure), ['block'], f)
    }
  })

  test('the matcher brings every call the gate would stop, and leaves the others alone', () => {
    const m = new RegExp(BUFFER_GATE_MATCHER)
    for (const t of ['mcp__buffer__anything', 'mcp__claude_ai_Buffer__create_post', 'mcp__BUFFER__x', 'mcp__social__create_post',
      'mcp__social__createPost', 'mcp__social__edit-post', 'mcp__social__delete_post', 'mcp__social__update_post_template',
      'mcp__social__deletePostTemplate', 'mcp__social__create_post_template']) {
      assert.ok(m.test(t), t)
      assert.notEqual(bufferDecision(t, {}, NOW), null, t)
    }
    for (const t of ['Bash', 'mcp__github__create_branch', 'mcp__x__update_post', 'mcp__x__create_postcard', 'mcp__x__get_post']) assert.ok(!m.test(t), t)
  })
})
