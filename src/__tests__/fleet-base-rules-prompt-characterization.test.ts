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
// Re-measured on the v1.56.0 merge, same check: 26-27 differing lines, the fork skill section only.
// Re-measured on the v1.55.0 merge (SCAFFOLDTZ1206 time section, hostTz): all 16 variants diffed against clean
// v1.55.0, the only difference is the fork skill section (26-27 lines).
const EXPECTED: Record<string, string> = {
  'en:own-curl:drive=none': 'bd490dcf5ef3536076fa715ddcc001cabff23b7cbd6e357916c0518679bfe576',
  'en:own-curl:drive=set': '539400c9969adb768222d373aa3326cce5f2e8998576cf63c055ed20d8b346d2',
  'en:own-helper:drive=none': 'a12006b110384b7068011268ebe9fe9bef775a349cc70b93e095c64d46f479d3',
  'en:own-helper:drive=set': 'd9a16a600dc50521135f28160918cdd8bf952ddb24044a943eda5e605898e0ca',
  'en:shared-curl:drive=none': 'fc653ed05438b729bb5e5707aa57af4d888740a9770dc04a32acca88f467631e',
  'en:shared-curl:drive=set': '24c495bc2f6f8647059aae72a3fe323fe38957c3de4cdd688965cdea69be536f',
  'en:shared-helper:drive=none': '54b499661666da34e5a8a3be64604faa624982f762af65acbfd478cd13f179a7',
  'en:shared-helper:drive=set': '369dbd9affaa67b5d8963de7584830b29ce44725af5e3c62430d02ec965c330c',
  'hu:own-curl:drive=none': 'cafd46b43df43984577274349312b80a063d04b483ef3b97a1f3de0d10e4f0d9',
  'hu:own-curl:drive=set': '5d6d324480966938579a1f7bfcbe3cd8bb1305dd4ece7788a87dc096ebc5aa57',
  'hu:own-helper:drive=none': '038002464057bfddd14752f7bab0985a682fba747660c071c7eccb781754dc5a',
  'hu:own-helper:drive=set': '4816668fa50b5a4f03ae533cd2d4eaa7dd3874556af95d4b82f5af4265e72e6e',
  'hu:shared-curl:drive=none': '9d5144cb9f3fb71c6c38ab6e2c344de10d0fd440ba1abd619d6b255139d6fec8',
  'hu:shared-curl:drive=set': '7e0f4041e8c221dc2ca09331111f16d6fff6bcfbda6c189d23f86406de50940a',
  'hu:shared-helper:drive=none': '9dec2360901e5d2e411e13cf555542cc222bdc7f5349b956777c2a316670cd5b',
  'hu:shared-helper:drive=set': 'c8ac5923f074db00a34a0512290879ed9d329ae500eefb411c5c93507b631f69',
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
