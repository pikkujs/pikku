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
import { loadTableDeclaration } from '../../../src/functions/db/table-declaration.js'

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
    const loaded = (await loadTableDeclaration(root))!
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
      columnsOf((await loadTableDeclaration(root))!.schema.tables, 'post'),
      ['id', 'title']
    )
    write('db/collections.ts', COLLECTIONS)
    write(
      'package.json',
      JSON.stringify({ exports: { './collections': './dist/collections.js' } })
    )
    assert.deepEqual(
      columnsOf((await loadTableDeclaration(root))!.schema.tables, 'post'),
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
