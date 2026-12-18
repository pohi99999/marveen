// FORK (WORKERTOKEN1026): the worker's own token is switched on by the file store/agent-tokens/worker.oauth-token, also
// when upstream's WORKER_OAUTH_TOKEN_FILE(_FAST) setting is empty. Without the default the worker would go back to a copy
// of the host login, whose rotating refresh token the main session also uses.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { STORE_DIR } from '../config.js'
import { WORKER_OAUTH_TOKEN_PATH, defaultWorkerTokenFile } from '../web/agent-worker.js'

let dir: string
let file: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'worker-token-default-')); file = join(dir, 'worker.oauth-token') })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe('defaultWorkerTokenFile', () => {
  it('the file lives at store/agent-tokens/worker.oauth-token', () => {
    expect(WORKER_OAUTH_TOKEN_PATH).toBe(join(STORE_DIR, 'agent-tokens', 'worker.oauth-token'))
  })
  it('no setting and no file: unset, the shared path stays', () => {
    expect(defaultWorkerTokenFile('', file)).toBe('')
    expect(defaultWorkerTokenFile(null, file)).toBeNull()
  })
  it('no setting and the file is there: the file is the setting', () => {
    writeFileSync(file, 'x')
    expect(defaultWorkerTokenFile('', file)).toBe(file)
    expect(defaultWorkerTokenFile(null, file)).toBe(file)
  })
  it('a dangling link counts as present, so the check refuses it instead of the worker using the host login', () => {
    symlinkSync(join(dir, 'gone'), file)
    expect(defaultWorkerTokenFile('', file)).toBe(file)
  })
  it('a given setting wins over the file', () => {
    writeFileSync(file, 'x')
    expect(defaultWorkerTokenFile('/other/token', file)).toBe('/other/token')
  })
})
