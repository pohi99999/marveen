// The creation prompt of a sub-agent's CLAUDE.md, pinned byte for byte (MIOAGENTINSTALL1114, PR-I3; plan 4.3, N12).
//
// The two install-dependent rule texts of that prompt (the unknown-sender golden rule and the eight fleet rules) are
// lifted into one renderer, renderFleetBaseRules, so that a package agent gets the same text in its shell. The lift
// must not change the prompt a hand-made agent is created from: this file was written and run green on the code
// BEFORE the lift, and pins the sha256 of the whole prompt for every input the two texts depend on (plan 4.3,
// addendum (5)): the language, the helper recipes or the curl ones, an own token or the shared one, a configured
// Drive folder or none. The temp root is replaced by a fixed word before hashing, so the hash is the same on every
// machine.
//
// When a later change edits the creation prompt on purpose, these hashes change with it: update them in the same
// change, after reading the new prompt.
import { describe, it, expect, vi, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readdirSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const tmpRoot = mkdtempSync(join(tmpdir(), 'marveen-fleet-base-rules-char-'))
// readEnvFile (src/env.ts) takes its folder from this at import time.
process.env.CLAUDECLAW_ENV_DIR = tmpRoot

const drive = { value: '' }
vi.mock('../config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../config.js')>()
  return {
    ...real,
    STORE_DIR: '/nonexistent/claudeclaw-test-store',
    PROJECT_ROOT: tmpRoot,
    OWNER_NAME: 'TestOwner',
    MAIN_AGENT_ID: 'agent-a',
    HEARTBEAT_AGENT_ID: 'heartbeat',
    BOT_NAME: 'Botty',
    CHANNEL_PROVIDER: 'telegram',
    WEB_PORT: 3420,
    OWNER_DRIVE_FOLDER: '',
    DASHBOARD_PUBLIC_URL: '',
    AGENT_API_ORIGIN: '',
    APP_TZ: 'Europe/Budapest',
    mainAgentRecipientLedgerEnabled: () => false,
  }
})
vi.mock('../settings-store.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../settings-store.js')>()
  return {
    ...real,
    getEffectiveSettingValue: (key: string) => {
      if (key === 'AGENT_TOKENS') return '1'
      if (key === 'OWNER_DRIVE_FOLDER') return drive.value
      return real.getEffectiveSettingValue(key)
    },
  }
})
vi.mock('../web/agent-config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../web/agent-config.js')>()
  return {
    ...real,
    agentDir: (name: string) => join(tmpRoot, 'agents', name),
    agentConfigRoot: () => join(tmpRoot, 'agents'),
    listAgentNames: () => ['own-helper', 'own-curl', 'shared-helper', 'shared-curl'],
    readAgentCapabilities: () => [],
  }
})
const captured = { prompt: '' }
vi.mock('../agent.js', () => ({
  runAgent: async (prompt: string) => { captured.prompt = prompt; return { text: '# Generated\n' } },
}))
vi.mock('../web/atomic-write.js', () => ({
  atomicWriteFileSync: (path: string, content: string) => writeFileSync(path, content, 'utf-8'),
}))

mkdirSync(join(tmpRoot, 'templates', 'profiles'), { recursive: true })
for (const f of readdirSync(join(__dirname, '..', '..', 'templates', 'profiles'))) {
  copyFileSync(join(__dirname, '..', '..', 'templates', 'profiles', f), join(tmpRoot, 'templates', 'profiles', f))
}
for (const n of ['own-helper', 'own-curl', 'shared-helper', 'shared-curl']) mkdirSync(join(tmpRoot, 'agents', n, '.claude'), { recursive: true })
for (const n of ['own-helper', 'own-curl']) writeFileSync(join(tmpRoot, 'agents', n, '.dashboard-token'), 'c'.repeat(64), { mode: 0o600 })
for (const n of ['own-curl', 'shared-curl']) {
  writeFileSync(join(tmpRoot, 'agents', n, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Bash(bash:*)'] } }), 'utf-8')
}

const sc = await import('../web/agent-scaffold.js')

afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }))

function setLang(lang: 'hu' | 'en'): void {
  writeFileSync(join(tmpRoot, '.env'), `AGENT_TEXT_LANG=${lang}\n`, 'utf-8')
}

async function promptFor(lang: 'hu' | 'en', name: string, driveFolder: string): Promise<string> {
  setLang(lang)
  drive.value = driveFolder
  captured.prompt = ''
  await sc.generateClaudeMd(name, 'Keeps the books.', 'claude-sonnet-4-6')
  return captured.prompt.split(tmpRoot).join('<ROOT>')
}

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

// Measured on develop c0951d76f, BEFORE renderFleetBaseRules was lifted out of the two prompts.
// FORK (SKILLSGIT914): re-measured on the fork merge of v1.51.0. The fork's prompt differs from upstream's only in the
// skill section (one git-managed tree, <repo>/.claude/skills, commit + push; no skill-propose recipe); every other
// byte is upstream's. Diffed variant by variant before these values were written.
// Re-measured on the v1.55.0 merge (SCAFFOLDTZ1206 time section, hostTz): all 16 variants diffed against clean
// v1.55.0, the only difference is the fork skill section (26-27 lines).
const EXPECTED: Record<string, string> = {
  'en:own-curl:drive=none': '4957970cbcb4d367e7ecb19f04145bea19fc6396b38b95e5e42c4aa83d18de3c',
  'en:own-curl:drive=set': 'c3bcd120fab84cc3395c52dcd025ce4e8d7949752998ea59b63580692ec2b8af',
  'en:own-helper:drive=none': 'ab433b885682e6387dcb3918d1aac8487415e46978da84389b0aae7defd9a3ed',
  'en:own-helper:drive=set': 'eaef6067e8225266f63eb96ab1b9e20fd135f8b8aa01e784129cbd7123632980',
  'en:shared-curl:drive=none': '9f6b0ea35dc2d1ed7e66f739c19d50be87b51d400a35cfc1ef9346992f22b604',
  'en:shared-curl:drive=set': '8c21205638fa074f2e79e06bc459da627e5ae4522e460e587d8fd8f4448d103f',
  'en:shared-helper:drive=none': 'c4dafd58b50aa24cdd5ba3260e968373e9f5d825de7f80bf0f05176d1fdb63f7',
  'en:shared-helper:drive=set': '64ad0bf64308beee7025888c4b6b70c2565f186fa611b62878972659dcf1d928',
  'hu:own-curl:drive=none': 'c8e3918eef713c2763d833d1158d22cfee0a32a7e2bf51d5bf81056abb3decbb',
  'hu:own-curl:drive=set': '65d66ccc48a2bde90cbc099cac0d2f9c3c5afac7d701182c767e4c49645c12dc',
  'hu:own-helper:drive=none': 'cb48278a87b7d523a00b44dabbddcc15ca17f8f5c126922dd7880320d27f93c9',
  'hu:own-helper:drive=set': '44e731c732b8f3d2c13d7758ab4b9df58a530cf77142b690ff916f8d3bbe2d66',
  'hu:shared-curl:drive=none': '4ff37e99bfc4889f74cfc1786d8b6396faec41f5f9b131015966746998744ec7',
  'hu:shared-curl:drive=set': '4a1bea10d2452c1d5ec55bb54b8a9776a9b236bec1f4cffeda8c5879786faff1',
  'hu:shared-helper:drive=none': 'b43c2563f6ba23c13bd7d88e9a8a430c37140858bf8fd0faae0c0288e6248831',
  'hu:shared-helper:drive=set': '3313cea3837b2aaa457cdf332543cc55093319357c0ba0893967fe623b3e51bd',
}

describe('the sub-agent creation prompt is byte-identical across the fleet base rules lift (N12)', () => {
  it('every variant of language, helper, own token and Drive folder hashes as before', async () => {
    const actual: Record<string, string> = {}
    // The prompt names the host zone (SCAFFOLDTZ1206): pinned to the mocked APP_TZ, so the hashes hold on every host.
    const savedTz = process.env.TZ
    process.env.TZ = 'Europe/Budapest'
    try {
      for (const lang of ['hu', 'en'] as const) {
        for (const name of ['own-helper', 'own-curl', 'shared-helper', 'shared-curl']) {
          for (const d of ['', 'DRIVEFOLDER123']) {
            const p = await promptFor(lang, name, d)
            expect(p.length).toBeGreaterThan(1000)
            actual[`${lang}:${name}:drive=${d ? 'set' : 'none'}`] = sha(p)
          }
        }
      }
    } finally {
      if (savedTz === undefined) delete process.env.TZ
      else process.env.TZ = savedTz
    }
    expect(actual).toEqual(EXPECTED)
  })

  it('the prompt embeds fleetBaseRulesTemplate verbatim, in both languages (one source)', async () => {
    for (const lang of ['hu', 'en'] as const) {
      for (const name of ['own-helper', 'shared-curl']) {
        const p = await promptFor(lang, name, 'DRIVEFOLDER123')
        const tokenPath = name === 'own-helper' ? '<ROOT>/agents/own-helper/.dashboard-token' : '<ROOT>/store/.dashboard-token'
        setLang(lang)
        const t = sc.fleetBaseRulesTemplate({ agentName: name, lang, helper: name === 'own-helper', tokenPath, driveFolder: 'DRIVEFOLDER123' })
        expect(p).toContain(t.split(tmpRoot).join('<ROOT>') + '\n\nOutput ONLY the markdown content, no code fences.')
      }
    }
  })

  it('the variants differ where the inputs differ (the matrix is not degenerate)', async () => {
    const a = await promptFor('hu', 'own-helper', '')
    expect(await promptFor('hu', 'own-helper', 'DRIVEFOLDER123')).toContain('drive/folders/DRIVEFOLDER123')
    expect(a).not.toContain('drive/folders/')
    expect(await promptFor('hu', 'shared-curl', '')).toContain('curl -s -X POST')
    expect(a).toContain('marveen-api.sh message AGENT_NAME agent-a')
    expect(await promptFor('en', 'own-helper', '')).toContain('## Fleet rules (UNBREAKABLE')
    expect(await promptFor('hu', 'own-curl', '')).toContain('agents/own-curl/.dashboard-token')
    expect(await promptFor('hu', 'shared-curl', '')).not.toContain('agents/shared-curl/.dashboard-token')
  })
})
