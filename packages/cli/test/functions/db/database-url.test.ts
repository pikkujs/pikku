import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { LocalVariablesService } from '@pikku/core/services'
import {
  applyDatabaseUrl,
  parseDatabaseUrl,
} from '../../../src/functions/db/database-url.js'

describe('parseDatabaseUrl', () => {
  test('postgres URL sets postgresUrl', () => {
    const url = 'postgres://user:pass@localhost:5432/mydb'
    assert.deepEqual(parseDatabaseUrl(url), { postgresUrl: url })
  })

  test('postgresql:// variant also sets postgresUrl', () => {
    const url = 'postgresql://user:pass@localhost:5432/mydb'
    assert.deepEqual(parseDatabaseUrl(url), { postgresUrl: url })
  })

  test('libsql URL returns empty object (remote, CLI does not handle it)', () => {
    assert.deepEqual(parseDatabaseUrl('libsql://db.turso.io?authToken=abc'), {})
  })

  test('https URL returns empty object (remote, CLI does not handle it)', () => {
    assert.deepEqual(parseDatabaseUrl('https://db.turso.io'), {})
  })

  test('http URL returns empty object', () => {
    assert.deepEqual(parseDatabaseUrl('http://localhost:8080'), {})
  })

  test('bare file path sets sqliteDb', () => {
    assert.deepEqual(parseDatabaseUrl('.pikku-runtime/dev.db'), {
      sqliteDb: '.pikku-runtime/dev.db',
    })
  })

  test('absolute file path sets sqliteDb', () => {
    assert.deepEqual(parseDatabaseUrl('/var/data/dev.db'), {
      sqliteDb: '/var/data/dev.db',
    })
  })

  test('another scheme is refused by name, never opened as a file, and the password is not echoed', () => {
    assert.throws(
      () => parseDatabaseUrl('mysql://root:hunter2@127.0.0.1/app'),
      (error: Error) =>
        /unsupported scheme 'mysql:\/\/'/.test(error.message) &&
        !error.message.includes('hunter2')
    )
  })

  test('a file: or sqlite: URL is not refused as an unknown scheme', () => {
    for (const url of ['file:///var/data/dev.db', 'sqlite://dev.db']) {
      assert.deepEqual(parseDatabaseUrl(url), { sqliteDb: url })
    }
  })
})

describe('applyDatabaseUrl', () => {
  const remote = 'postgres://app:secret@db.example.com/app'
  const withUrl = (url: string) =>
    new LocalVariablesService({ DATABASE_URL: url })

  test('without DATABASE_URL the project config stands', async () => {
    const config = { sqliteDb: 'dev.db' }
    assert.deepEqual(
      await applyDatabaseUrl(config, new LocalVariablesService({})),
      config
    )
  })

  test('DATABASE_URL replaces a database of the other kind, never joins it', async () => {
    assert.deepEqual(
      await applyDatabaseUrl({ sqliteDb: 'dev.db' }, withUrl(remote)),
      { postgresUrl: remote, fromEnvironment: true }
    )
  })

  test('the rest of the project config stays', async () => {
    const content = { localFileUploadPath: 'pictures' }
    const applied = await applyDatabaseUrl(
      { sqliteDb: 'dev.db', content },
      withUrl(remote)
    )
    assert.deepEqual(applied.content, content)
    assert.equal(applied.sqliteDb, undefined)
  })

  test("a Postgres the project config names too is the project's own", async () => {
    const applied = await applyDatabaseUrl(
      { postgresUrl: remote },
      withUrl(remote)
    )
    assert.equal(applied.fromEnvironment, false)
  })
})
