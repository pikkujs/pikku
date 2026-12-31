import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSqliteRuntime } from '@pikku/migrator-sql/sqlite'
import {
  generateMigrations,
  migrateAndCodegen,
  resolveDb,
  type ResolvedDb,
} from '../../../src/functions/db/local-db.js'
import type { ColumnInfo } from '../../../src/functions/db/db-introspector.js'
import {
  loadTableDeclaration,
  refuseTableChanges,
} from '../../../src/functions/db/table-declaration.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pikku-collection-timestamps-'))
  mkdirSync(join(root, 'db'), { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const write = (file: string, source: string) =>
  writeFileSync(join(root, file), source)

const TABLES = `export const tables = {
  post: { columns: {
    id: { type: 'key', primaryKey: true },
    title: { type: 'text', required: true },
  } },
  booking: { columns: {
    id: { type: 'key', primaryKey: true },
    createdAt: { type: 'timestamp', required: true },
  } },
  ledger: { declareOnly: true, columns: { id: { type: 'key', primaryKey: true } } },
  plain: { columns: { id: { type: 'key', primaryKey: true } } },
}
`

const collection = (title: string) => `{
    label: '${title}', title: '${title}',
    list: { columns: ['${title}'] },
  }`

const COLLECTIONS = `export const collections = {
  post: ${collection('title')},
  booking: { label: 'Bookings', title: 'id', list: { columns: ['id'] } },
  ledger: { label: 'Ledger', title: 'id', list: { columns: ['id'] } },
}
`

const columnsOf = (tables: any, name: string) =>
  Object.keys((tables[name] ?? {}).columns ?? {})

describe('the tables behind collections', () => {
  test('gain a created and an updated date, and no other table does', async () => {
    write('db/tables.ts', TABLES)
    write('db/collections.ts', COLLECTIONS)
    const loaded = (await loadTableDeclaration(root, join(root, '.pikku')))!
    const tables = loaded.schema.tables as any
    assert.deepEqual(columnsOf(tables, 'post'), [
      'id',
      'title',
      'createdAt',
      'updatedAt',
    ])
    assert.equal(tables.post.columns.createdAt.required, true)
    assert.deepEqual(tables.post.columns.updatedAt.default, { now: true })
    assert.deepEqual(tables.post.columns.updatedAt.onUpdate, { now: true })
    // Hand-declared: reused as it is, the updated date added beside it.
    assert.deepEqual(columnsOf(tables, 'booking'), [
      'id',
      'createdAt',
      'updatedAt',
    ])
    assert.equal(tables.booking.columns.createdAt.default, undefined)
    // Migrations create these: nothing generated can add a column.
    assert.deepEqual(columnsOf(loaded.declareOnly, 'ledger'), ['id'])
    assert.deepEqual(columnsOf(tables, 'plain'), ['id'])
  })

  test('are left alone without db/collections.ts, and in an addon that ships handlers', async () => {
    write('db/tables.ts', TABLES)
    assert.deepEqual(
      columnsOf(
        (await loadTableDeclaration(root, join(root, '.pikku')))!.schema.tables,
        'post'
      ),
      ['id', 'title']
    )
    write('db/collections.ts', COLLECTIONS)
    write(
      'package.json',
      JSON.stringify({ exports: { './collections': './dist/collections.js' } })
    )
    assert.deepEqual(
      columnsOf(
        (await loadTableDeclaration(root, join(root, '.pikku')))!.schema.tables,
        'post'
      ),
      ['id', 'title']
    )
  })
})

describe('an existing table that becomes a collection', () => {
  const sqlite = (): ResolvedDb =>
    resolveDb({ sqliteDb: 'dev.db' }, root, join(root, '.pikku'))!

  const generate = async (resolved: ResolvedDb) => {
    const result = await generateMigrations(
      resolved,
      root,
      ['src'],
      { error: (message: string) => assert.fail(message) },
      [],
      new Set(),
      {}
    )
    return {
      ...result,
      written: result.written.filter(({ source }) => source === 'app-tables'),
    }
  }

  test('gets an additive migration that backfills the rows it has', async () => {
    write('db/tables.ts', TABLES.replace(/  ledger:.*\n/, ''))
    const resolved = sqlite()
    await generate(resolved)
    await migrateAndCodegen(resolved)
    const runtime = await loadSqliteRuntime()
    const seed = runtime.open((resolved as any).dbFile)
    seed.prepare(`INSERT INTO post (id, title) VALUES ('p1', 'Old')`).run()
    seed.close()

    write('db/collections.ts', COLLECTIONS.replace(/  ledger:.*\n/, ''))
    const { written, refusals } = await generate(resolved)
    assert.deepEqual(refusals, [])
    assert.equal(written.length, 1)
    const sql = readFileSync(written[0]!.file, 'utf8')
    assert.match(sql, /ALTER TABLE "post" ADD COLUMN "created_at"/)
    assert.match(sql, /ALTER TABLE "post" ADD COLUMN "updated_at"/)
    // The hand-declared column is not added a second time.
    assert.doesNotMatch(sql, /ALTER TABLE "booking" ADD COLUMN "created_at"/)
    assert.match(sql, /ALTER TABLE "booking" ADD COLUMN "updated_at"/)
    assert.doesNotMatch(sql, /DROP/)

    await migrateAndCodegen(resolved)
    const check = runtime.open((resolved as any).dbFile)
    const row = check
      .prepare(`SELECT created_at, updated_at FROM post WHERE id = 'p1'`)
      .get() as { created_at: string; updated_at: string }
    check.close()
    // Nothing is left to generate: the literal backfill default is accepted as
    // what a `now` default becomes on a sqlite table that exists.
    assert.deepEqual((await generate(resolved)).written, [])
    assert.match(String(row.created_at), /^\d{4}-\d{2}-\d{2}/)
    assert.equal(row.created_at, row.updated_at)
  })

  test('writes the literal default for the dates only, not for another now column', async () => {
    write('db/tables.ts', TABLES.replace(/  ledger:.*\n/, ''))
    const resolved = sqlite()
    await generate(resolved)
    await migrateAndCodegen(resolved)
    write('db/collections.ts', COLLECTIONS.replace(/  ledger:.*\n/, ''))
    write(
      'db/tables.ts',
      TABLES.replace(/  ledger:.*\n/, '').replace(
        `title: { type: 'text', required: true },`,
        `title: { type: 'text', required: true },\n    seenAt: { type: 'timestamp', default: { now: true } },`
      )
    )
    const { written } = await generate(resolved)
    const sql = readFileSync(written[0]!.file, 'utf8')
    assert.match(sql, /ADD COLUMN "created_at"[^;]*default '\d{4}-/i)
    assert.match(sql, /ADD COLUMN "seen_at"[^;]*CURRENT_TIMESTAMP/i)
  })
})

const sqlite = (): ResolvedDb =>
  resolveDb({ sqliteDb: 'dev.db' }, root, join(root, '.pikku'))!

const generate = (resolved: ResolvedDb) =>
  generateMigrations(
    resolved,
    root,
    ['src'],
    { error: (message: string) => assert.fail(message) },
    [],
    new Set(),
    {}
  )

describe('a collection table on sqlite', () => {
  test('stores every date as ISO text, from the default and the update trigger', async () => {
    write('db/tables.ts', TABLES.replace(/  ledger:.*\n/, ''))
    write('db/collections.ts', COLLECTIONS.replace(/  ledger:.*\n/, ''))
    const resolved = sqlite()
    const first = await generate(resolved)
    const sql = readFileSync(
      first.written.find(({ source }) => source === 'app-tables')!.file,
      'utf8'
    )
    assert.match(
      sql,
      /"created_at"[^,\n]*default \(strftime\('%Y-%m-%dT%H:%M:%fZ','now'\)\)/i
    )
    assert.doesNotMatch(sql, /"created_at"[^,\n]*CURRENT_TIMESTAMP/i)
    assert.match(sql, /strftime/)

    await migrateAndCodegen(resolved)
    const runtime = await loadSqliteRuntime()
    const db = runtime.open((resolved as any).dbFile)
    const past = '2000-01-01T00:00:00.000Z'
    db.prepare(
      `INSERT INTO post (id, title, updated_at) VALUES ('p1', 'A', ?)`
    ).run(past)
    db.prepare(`UPDATE post SET title = 'B' WHERE id = 'p1'`).run()
    const row = db
      .prepare(`SELECT created_at, updated_at FROM post WHERE id = 'p1'`)
      .get() as { created_at: string; updated_at: string }
    db.close()
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
    assert.match(row.created_at, iso)
    assert.match(row.updated_at, iso)
    // The trigger fired: the update moved the date off the one it was given.
    assert.notEqual(row.updated_at, past)
    assert.ok(row.updated_at > past)
    // No false drift on the next run.
    const again = await generate(resolved)
    assert.deepEqual(again.refusals, [])
    assert.deepEqual(
      again.written.filter(({ source }) => source === 'app-tables'),
      []
    )
  })

  test('a project made before the ISO default has no drift', async () => {
    write('db/tables.ts', TABLES.replace(/  ledger:.*\n/, ''))
    write('db/collections.ts', COLLECTIONS.replace(/  ledger:.*\n/, ''))
    const resolved = sqlite()
    await generate(resolved)
    // What the earlier generate wrote: CURRENT_TIMESTAMP defaults.
    const dir = (resolved as any).migrationsDir as string
    const { readdirSync } = await import('node:fs')
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
      const path = join(dir, file)
      writeFileSync(
        path,
        readFileSync(path, 'utf8').replaceAll(
          "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
          'CURRENT_TIMESTAMP'
        )
      )
    }
    const again = await generate(resolved)
    assert.deepEqual(again.refusals, [])
    assert.deepEqual(
      again.written.filter(({ source }) => source === 'app-tables'),
      []
    )
  })
})

describe('db generate and the collections it depends on', () => {
  test('stops, naming the file, when db/collections.ts does not load', async () => {
    write('db/tables.ts', TABLES.replace(/  ledger:.*\n/, ''))
    write('db/collections.ts', 'export const collections = {')
    await assert.rejects(
      generate(sqlite()),
      /db\/collections\.ts could not be loaded/
    )
  })

  test('names a date column that cannot hold a date on an app table', async () => {
    write(
      'db/tables.ts',
      `export const tables = { post: { columns: {
        id: { type: 'key', primaryKey: true },
        createdAt: { type: 'integer' },
      } } }`
    )
    write(
      'db/collections.ts',
      `export const collections = { post: { label: 'Posts', title: 'id', list: { columns: ['id'] } } }`
    )
    await assert.rejects(
      generate(sqlite()),
      /post\.createdAt.*must be a timestamp column/s
    )
  })

  test('leaves a declareOnly table with an integer date alone', async () => {
    write(
      'db/tables.ts',
      `export const tables = { post: { declareOnly: true, columns: {
        id: { type: 'key', primaryKey: true },
        createdAt: { type: 'integer' },
      } } }`
    )
    write(
      'db/collections.ts',
      `export const collections = { post: { label: 'Posts', title: 'id', list: { columns: ['id'] } } }`
    )
    const loaded = (await loadTableDeclaration(root, join(root, '.pikku')))!
    assert.deepEqual(columnsOf(loaded.declareOnly, 'post'), ['id', 'createdAt'])
  })
})

describe('the drift check for a sqlite date default', () => {
  const column = (defaultValue: string | null): ColumnInfo => ({
    name: 'created_at',
    type: 'TIMESTAMP',
    notNull: true,
    pk: false,
    defaultValue,
  })
  const ISO = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
  const refusals = (
    desired: string,
    actual: string,
    stamped: boolean
  ): string[] =>
    refuseTableChanges(
      'post',
      new Map([['created_at', column(desired)]]),
      new Map([['created_at', column(actual)]]),
      join(root, 'db/migrations'),
      root,
      undefined,
      'sqlite',
      () => stamped
    ).refusals

  test('accepts the literal and the old default on a system date column', () => {
    for (const actual of [
      "'2026-12-05T10:00:00.000Z'",
      'CURRENT_TIMESTAMP',
      ISO,
    ]) {
      assert.deepEqual(refusals(ISO, actual, true), [], actual)
      assert.deepEqual(refusals('CURRENT_TIMESTAMP', actual, true), [], actual)
    }
  })

  test('refuses the literal on a column that is not a system date', () => {
    assert.equal(
      refusals('CURRENT_TIMESTAMP', "'2026-12-05T10:00:00.000Z'", false).length,
      1
    )
    assert.equal(refusals(ISO, 'CURRENT_TIMESTAMP', false).length, 1)
  })
})
