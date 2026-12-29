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
// Re-pinned for the memory-search wording (#1974 relaxed pass): only that sentence differs in each variant.
// Re-pinned when the server began to append the shared sections itself (claude-md-fixed-sections.test.ts): the prompt shows them
// with the agent's name filled in and asks for the agent's own part only; the curl daily log has its line break escaped.
// Re-pinned for the helper's schedule-propose recipe (SCHEDPROPOSETEXT1219): only the helper variants change.
// Re-pinned for that recipe's --summary-file (GAPPROVALSUMMARY1223): only the helper variants change.
const EXPECTED: Record<string, string> = {
  'en:own-curl:drive=none': '752320706d14045f353c0140ac55625936598c34de90a64a9e1fea2f91381edb',
  'en:own-curl:drive=set': 'cd652801b316e4cf7e2231adf8d1a437e6553cfd94253058b1b0d586b3ef92c0',
  'en:own-helper:drive=none': 'f397d55da48051f6bd9da027b0ae303be7f0434104c118798aeb7489d73c397c',
  'en:own-helper:drive=set': '7191bcfe48d7db89526921ad411d4d4e459531c08cf93664b8a790c6bcc23ed8',
  'en:shared-curl:drive=none': '662ac42ca5c7e328e14fe4a87f1cca13c2e8d7530aa19893e46438da2914a701',
  'en:shared-curl:drive=set': 'da6e31b37454a31027de88120d2e2f874e89169012f4d8203e2ced3f8a9263f8',
  'en:shared-helper:drive=none': '7a81301a24b9d1445740e7aceec67139c64de2876f0c24a5e79e2d57754c588e',
  'en:shared-helper:drive=set': '214ac2152ef250819b5cfb6af4389ef15bd2c25df2957f49cfccc918a2f53e0a',
  'hu:own-curl:drive=none': 'cdcc0e3f4019ee11222ba8a0dba2c30caa45413a1ccfd4b1bc5b88be374ede9f',
  'hu:own-curl:drive=set': '863d76d8734170840a27c1ae114409bd2407aa690205603ff6bbb6f2916e3490',
  'hu:own-helper:drive=none': '39a9d9ebd39a6dc48ebe85d483f3fa73b180057692abad8ce246963dd47a2e4e',
  'hu:own-helper:drive=set': 'd8ffae521eb4ce704b994895547d9750682157cf97a79c70216594e726f691ea',
  'hu:shared-curl:drive=none': '5aff3ce2e460e97ced175cae3d5387cb40e8c59398296f6eab3baf62b8534675',
  'hu:shared-curl:drive=set': 'b810d429d1280841ff814ec0ad63509e64123be5a4a821bd981c27ecd3d40340',
  'hu:shared-helper:drive=none': '593b2a4e90e5af8e038808fa525daec2229d10e9de851f3c9aeb978594ffab38',
  'hu:shared-helper:drive=set': 'ce5ab1992b299a999d11b44718977a2b5e760cacbaf1c5c02f1bfa06d7796a3f',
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
        expect(p).toContain(t.split(tmpRoot).join('<ROOT>').split('AGENT_NAME').join(name) + '\n</appended_sections>')
      }
    }
  })

  it('the variants differ where the inputs differ (the matrix is not degenerate)', async () => {
    const a = await promptFor('hu', 'own-helper', '')
    expect(await promptFor('hu', 'own-helper', 'DRIVEFOLDER123')).toContain('drive/folders/DRIVEFOLDER123')
    expect(a).not.toContain('drive/folders/')
    expect(await promptFor('hu', 'shared-curl', '')).toContain('curl -s -X POST')
    expect(a).toContain('marveen-api.sh message own-helper agent-a')
    expect(await promptFor('en', 'own-helper', '')).toContain('## Fleet rules (UNBREAKABLE')
    expect(await promptFor('hu', 'own-curl', '')).toContain('agents/own-curl/.dashboard-token')
    expect(await promptFor('hu', 'shared-curl', '')).not.toContain('agents/shared-curl/.dashboard-token')
  })
})
