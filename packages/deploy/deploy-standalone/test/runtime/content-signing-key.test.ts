import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { LocalSecretService, LocalVariablesService } from '@pikku/core/services'

import {
  CONTENT_SIGNING_KEY_FILE,
  resolveContentSigningKey,
} from '../../src/runtime/content-signing-key.js'

const secrets = (values: Record<string, string> = {}) =>
  new LocalSecretService(new LocalVariablesService(values))

describe('resolveContentSigningKey', () => {
  let dir: string
  let sidecar: Record<string, string>

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pikku-signing-key-'))
    sidecar = { PIKKU_DATA_DIR: dir, PIKKU_PARENT_PID: '1' }
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  test('a sidecar creates a private key once and keeps it', async () => {
    const key = await resolveContentSigningKey(secrets(), sidecar)
    assert.ok(key.length >= 32)
    assert.equal(await resolveContentSigningKey(secrets(), sidecar), key)
    const path = join(dir, CONTENT_SIGNING_KEY_FILE)
    assert.equal(await readFile(path, 'utf8'), key)
    if (process.platform !== 'win32') {
      assert.equal((await stat(path)).mode & 0o777, 0o600)
    }
  })

  test('a supplied secret wins over a generated one', async () => {
    const key = await resolveContentSigningKey(
      secrets({ PIKKU_CONTENT_SIGNING_KEY: 'k'.repeat(32) }),
      sidecar
    )
    assert.equal(key, 'k'.repeat(32))
    await assert.rejects(stat(join(dir, CONTENT_SIGNING_KEY_FILE)))
  })

  test('a server with no desktop shell must be given the key', async () => {
    await assert.rejects(
      resolveContentSigningKey(secrets(), { PIKKU_DATA_DIR: dir }),
      /PIKKU_CONTENT_SIGNING_KEY/
    )
    await assert.rejects(stat(join(dir, CONTENT_SIGNING_KEY_FILE)))
  })
})
