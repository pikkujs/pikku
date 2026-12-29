import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSqliteRuntime } from '@pikku/migrator-sql/sqlite'
import {
  introspectSchema,
  migrateAndCodegen,
  resolveDb,
  updateDatabase,
  withPostgresClient,
  type ResolvedDb,
  type ResolvedPostgresDb,
} from '../../../src/functions/db/local-db.js'

let root: string
let version = 0
const logger = { error: (msg: string) => assert.fail(msg) }

const item = (columns = '', rest = '') =>
  `item: { columns: { id: { type: 'key', primaryKey: true }, name: { type: 'text', required: true }, ${columns} }, ${rest} }`

function declare(...tables: string[]) {
  mkdirSync(join(root, 'db'), { recursive: true })
  const file = join(root, 'db', 'tables.ts')
  writeFileSync(file, `export const tables = {\n  ${tables.join(',\n  ')}\n}\n`)
  const at = new Date(Date.now() + ++version * 1000)
  utimesSync(file, at, at)
}

const update = async (resolved: ResolvedDb, allowDestructive?: boolean) => {
  const result = await updateDatabase(
    resolved,
    root,
    ['src'],
    logger,
    [],
    new Set(),
    { allowDestructive }
  )
  return {
    ...result,
    written: result.written.filter(({ source }) => source === 'app-tables'),
  }
}

const handWritten = (resolved: ResolvedDb, sql: string) => {
  mkdirSync(resolved.migrationsDir, { recursive: true })
  writeFileSync(join(resolved.migrationsDir, '0001-init.sql'), sql)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pikku-update-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const engines = {
  sqlite: {
    project: (): ResolvedDb =>
      resolveDb({ sqliteDb: 'dev.db' }, root, join(root, '.pikku'))!,
    query: async (resolved: ResolvedDb, sql: string) => {
      assert.ok(resolved.dialect === 'sqlite')
      const db = (await loadSqliteRuntime()).open(resolved.dbFile)
      try {
        return db.prepare(sql).all() as Record<string, unknown>[]
      } finally {
        db.close()
      }
    },
  },
  postgres: {
    project: (): ResolvedDb => {
      mkdirSync(join(root, 'db', 'postgres'), { recursive: true })
      return resolveDb({}, root, join(root, '.pikku'))!
    },
    query: async (resolved: ResolvedDb, sql: string) =>
      withPostgresClient(
        resolved as ResolvedPostgresDb,
        async (client) =>
          (await client.query<Record<string, unknown>>(sql)).rows
      ),
  },
}

const run = async (resolved: ResolvedDb, sql: string) => {
  await engines[resolved.dialect].query(resolved, sql)
}
const columnsOf = async (resolved: ResolvedDb, table: string) => {
  const schema = await introspectSchema(resolved)
  const columns = schema.get(table) ?? schema.get(`public.${table}`)
  return columns && [...columns.keys()].sort()
}

for (const [name, { project, query }] of Object.entries(engines)) {
  describe(`db update on ${name}`, () => {
    test('an empty database gets the tables, and a second run changes nothing', async () => {
      const resolved = project()
      declare(item('', `indexes: [{ columns: ['name'] }]`))
      const first = await update(resolved)
      assert.deepEqual(first.refusals, [])
      assert.equal(first.written.length, 1)
      assert.deepEqual(await columnsOf(resolved, 'item'), ['id', 'name'])

      const second = await update(resolved)
      assert.deepEqual(second.written, [])
      assert.ok(second.upToDate.includes('app-tables'))
      assert.ok(
        !existsSync(join(resolved.migrationsDir, '0001-app-tables.sql'))
      )
    })

    test('a new column is added to the rows that are there', async () => {
      const resolved = project()
      declare(item())
      await update(resolved)
      await run(resolved, `INSERT INTO item (id, name) VALUES ('a', 'first')`)

      declare(item(`note: { type: 'text' }`))
      assert.equal((await update(resolved)).written.length, 1)
      assert.deepEqual(await query(resolved, 'SELECT * FROM item'), [
        { id: 'a', name: 'first', note: null },
      ])
    })

    test('a database built by migration files is taken as it is', async () => {
      const resolved = project()
      handWritten(
        resolved,
        'CREATE TABLE item (id TEXT PRIMARY KEY, name TEXT NOT NULL);'
      )
      declare(`other: { columns: { id: { type: 'key', primaryKey: true } } }`)
      await migrateAndCodegen(resolved)
      rmSync(resolved.migrationsDir, { recursive: true })
      if (name === 'postgres') mkdirSync(resolved.migrationsDir)

      declare(item(`note: { type: 'text' }`))
      const { refusals, written } = await update(resolved)
      assert.deepEqual(refusals, [])
      assert.equal(written.length, 1)
      assert.deepEqual(await columnsOf(resolved, 'item'), [
        'id',
        'name',
        'note',
      ])
      assert.deepEqual(
        (
          await query(resolved, 'SELECT name FROM sql_migrations ORDER BY name')
        ).at(0),
        { name: '0001-init.sql' }
      )
    })

    test('a change made to the database outside pikku is seen', async () => {
      const resolved = project()
      declare(item())
      await update(resolved)
      await run(resolved, 'ALTER TABLE item ADD COLUMN note TEXT')

      declare(item(`note: { type: 'text' }`))
      assert.deepEqual((await update(resolved)).written, [])
    })

    test('a dropped column waits for approval and takes the whole update with it', async () => {
      const resolved = project()
      declare(item(`note: { type: 'text' }`))
      await update(resolved)
      await run(resolved, `INSERT INTO item VALUES ('a', 'first', 'kept')`)

      declare(item(`extra: { type: 'text' }`))
      const refused = await update(resolved)
      assert.deepEqual(
        refused.destructive.map(({ column }) => column),
        ['note']
      )
      assert.deepEqual(refused.written, [])
      assert.deepEqual(await query(resolved, 'SELECT * FROM item'), [
        { id: 'a', name: 'first', note: 'kept' },
      ])

      assert.deepEqual((await update(resolved, true)).destructive, [])
      assert.deepEqual(await query(resolved, 'SELECT * FROM item'), [
        { id: 'a', name: 'first', extra: null },
      ])
    })

    test('only a table that was declared before is dropped', async () => {
      const resolved = project()
      const other = `other: { columns: { id: { type: 'key', primaryKey: true } } }`
      declare(item(), other)
      await update(resolved)
      await run(resolved, 'CREATE TABLE mine (id TEXT)')

      declare(other)
      const refused = await update(resolved)
      assert.deepEqual(
        refused.destructive.map(({ kind, table }) => [kind, table]),
        [['dropTable', 'item']]
      )
      await update(resolved, true)
      assert.equal(await columnsOf(resolved, 'item'), undefined)
      assert.deepEqual(await columnsOf(resolved, 'mine'), ['id'])
    })

    test('a rename keeps the rows', async () => {
      const resolved = project()
      declare(item(`note: { type: 'text' }`))
      await update(resolved)
      await run(resolved, `INSERT INTO item VALUES ('a', 'first', 'kept')`)

      declare(item(`remark: { type: 'text', renamedFrom: 'note' }`))
      assert.deepEqual((await update(resolved)).refusals, [])
      assert.deepEqual(await query(resolved, 'SELECT remark FROM item'), [
        { remark: 'kept' },
      ])
    })

    test('a refusal leaves everything as it was', async () => {
      const resolved = project()
      declare(item(`size: { type: 'integer' }`))
      await update(resolved)
      const before = await query(resolved, 'SELECT * FROM sql_migrations')

      declare(
        item(`size: { type: 'text' }`),
        `fresh: { columns: { id: { type: 'key', primaryKey: true } } }`
      )
      const { refusals, written } = await update(resolved)
      assert.equal(refusals.length, 1)
      assert.deepEqual(written, [])
      assert.equal(await columnsOf(resolved, 'fresh'), undefined)
      assert.deepEqual(
        await query(resolved, 'SELECT * FROM sql_migrations'),
        before
      )
    })

    test('a later db migrate does not look for a file', async () => {
      const resolved = project()
      declare(item())
      await update(resolved)
      const { migrate } = await migrateAndCodegen(resolved)
      assert.deepEqual(migrate.applied, [])
    })
  })
}

describe('db update against the rows on postgres', () => {
  test('a check the rows break is refused and nothing changes', async () => {
    const resolved = engines.postgres.project()
    declare(item(`state: { type: 'text' }`))
    await update(resolved)
    await run(resolved, `INSERT INTO item VALUES ('a', 'first', 'odd')`)

    declare(
      item(
        `state: { type: 'text', enum: ['open', 'done'] }, extra: { type: 'text' }`
      )
    )
    const { refusals } = await update(resolved)
    assert.equal(refusals.length, 1)
    assert.match(refusals[0]!, /rows in .*item already break the check/)
    assert.deepEqual(await columnsOf(resolved, 'item'), ['id', 'name', 'state'])

    await run(resolved, `UPDATE item SET state = 'open'`)
    assert.deepEqual((await update(resolved)).refusals, [])
    await assert.rejects(
      run(resolved, `INSERT INTO item VALUES ('b', 'second', 'odd')`)
    )
  })
})
