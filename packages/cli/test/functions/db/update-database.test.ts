import { planDeclaredTables, withLiveDatabase } from '@pikku/kysely/update'
import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { declareSchema } from '../../../src/functions/db/local-db.js'
import { openSqlite } from '../../../src/functions/db/sqlite/sqlite-extensions.js'
import {
  updateFromDeclaredSchema,
  type DeclaredSchema,
  type UpdateApproval,
} from '@pikku/kysely/update'
import { loadSqliteRuntime } from '@pikku/migrator-sql/sqlite'
import {
  generateMigrations,
  planTarget,
  materializeWith,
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

/** What a shipped build does: the declaration went through a file, and there is no project. */
const updateFromBuild = async (
  resolved: ResolvedDb,
  declared: DeclaredSchema,
  options: UpdateApproval
) => {
  const carried = JSON.parse(JSON.stringify(declared)) as DeclaredSchema
  const migrationsDir = join(root, 'not-shipped')
  if (resolved.dialect === 'postgres') {
    return withPostgresClient(resolved, (client) =>
      updateFromDeclaredSchema(
        { dialect: 'postgres', client },
        carried,
        migrationsDir,
        options
      )
    )
  }
  const db = await openSqlite(resolved, resolved.dbFile)
  try {
    return await updateFromDeclaredSchema(
      { dialect: 'sqlite', db },
      carried,
      migrationsDir,
      options
    )
  } finally {
    db.close()
  }
}

const update = async (
  resolved: ResolvedDb,
  allowDestructive?: boolean,
  approved?: string[]
) => {
  const from = [root, ['src'], logger, [], new Set<string>()] as const
  const result = process.env.PIKKU_TEST_UPDATE_FROM_BUILD
    ? await updateFromBuild(resolved, await declareSchema(resolved, ...from), {
        allowDestructive,
        approved,
      })
    : await updateDatabase(resolved, ...from, { allowDestructive, approved })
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

    test('a reference to a table the database does not have is refused', async () => {
      const resolved = project()
      handWritten(resolved, 'CREATE TABLE hand (id TEXT PRIMARY KEY);')
      declare(item(`handId: { references: 'hand.id' }`))
      const { refusals } = await update(resolved)
      assert.equal(refusals.length, 1)
      assert.match(refusals[0]!, /references hand\.id/)
      assert.equal(await columnsOf(resolved, 'item'), undefined)

      await run(resolved, 'CREATE TABLE hand (id TEXT PRIMARY KEY)')
      assert.deepEqual((await update(resolved)).refusals, [])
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

for (const [name, { project, query }] of Object.entries(engines)) {
  describe(`what db update must not lose on ${name}`, () => {
    test('an approval covers only what was shown', async () => {
      const resolved = project()
      declare(item(`note: { type: 'text' }`))
      await update(resolved)
      declare(item())
      const shown = await update(resolved)
      await run(resolved, 'ALTER TABLE item ADD COLUMN later TEXT')
      const approved = await update(
        resolved,
        true,
        shown.destructive.map(({ what }) => what)
      )
      assert.equal(approved.destructive.length, 1)
      assert.match(approved.destructive[0]!.what, /item\.later/)
      assert.deepEqual(approved.written, [])
      assert.ok((await columnsOf(resolved, 'item'))!.includes('note'))
    })

    test('a table made by hand under a name that was let go of is left alone', async () => {
      const resolved = project()
      declare(item(), item().replace('item:', 'scrap:'))
      await update(resolved)
      declare(item())
      await update(resolved, true)
      assert.equal(await columnsOf(resolved, 'scrap'), undefined)
      await run(resolved, 'CREATE TABLE scrap (mine TEXT)')
      const after = await update(resolved, true)
      assert.deepEqual(after.destructive, [])
      assert.deepEqual(await columnsOf(resolved, 'scrap'), ['mine'])
    })

    test('a skipped rename is refused in a database that migration files made', async () => {
      const resolved = project()
      const thing = item().replace('item:', 'thing:')
      const widget = item('', `renamedFrom: 'item'`).replace('item:', 'widget:')
      const made = async () => {
        mkdirSync(resolved.migrationsDir, { recursive: true })
        declare(thing)
        await generateMigrations(resolved, root, ['src'], logger, [], new Set())
        await migrateAndCodegen(resolved)
        await run(resolved, `INSERT INTO thing (id, name) VALUES ('a', 'kept')`)
      }
      await made()
      declare(widget)
      assert.match(
        (await update(resolved)).refusals[0]!,
        /thing would be dropped/
      )

      // Without the files nobody knows that thing was declared.
      for (const file of readdirSync(resolved.migrationsDir)) {
        rmSync(join(resolved.migrationsDir, file))
      }
      assert.match(
        (await update(resolved)).refusals[0]!,
        /an older name cannot be ruled out/
      )
      assert.equal(await columnsOf(resolved, 'widget'), undefined)

      declare(widget.replace(`'item'`, `['item', 'thing']`))
      assert.deepEqual((await update(resolved)).refusals, [])
      assert.deepEqual(await query(resolved, 'SELECT name FROM widget'), [
        { name: 'kept' },
      ])
    })

    test('a table an older file named is a person’s once the newest file is gone', async () => {
      const resolved = project()
      mkdirSync(resolved.migrationsDir, { recursive: true })
      const generate = (...tables: string[]) => {
        declare(...tables)
        return generateMigrations(
          resolved,
          root,
          ['src'],
          logger,
          [],
          new Set(),
          { allowDestructive: true }
        )
      }
      await generate(item(), item().replace('item:', 'gone:'))
      await generate(item())
      await migrateAndCodegen(resolved, { allowDestructive: true })
      await run(resolved, 'CREATE TABLE gone (mine text)')
      const last = readdirSync(resolved.migrationsDir).sort().at(-1)!
      rmSync(join(resolved.migrationsDir, last))

      assert.deepEqual((await update(resolved)).destructive, [])
      assert.deepEqual(await columnsOf(resolved, 'gone'), ['mine'])
    })

    test('a file the database never applied says nothing about it', async () => {
      const resolved = project()
      declare(item())
      await update(resolved)
      await run(resolved, 'CREATE TABLE scrap (mine TEXT)')
      handWritten(resolved, '-- pikku:tables scrap\n')
      const after = await update(resolved, true)
      assert.deepEqual(after.destructive, [])
      assert.deepEqual(await columnsOf(resolved, 'scrap'), ['mine'])
    })

    test('a table renamed in the declaration is created where neither exists, and the rename can stay', async () => {
      const resolved = project()
      declare(item().replace('item: {', `thing: { renamedFrom: 'item',`))
      assert.deepEqual((await update(resolved)).refusals, [])
      const again = await update(resolved)
      assert.deepEqual([again.refusals, again.notes], [[], []])
      await run(resolved, 'CREATE TABLE item (mine TEXT)')
      assert.deepEqual((await update(resolved)).refusals, [])
      assert.deepEqual(await columnsOf(resolved, 'item'), ['mine'])
    })

    test('a database that missed a rename is not asked to drop the rows', async () => {
      const resolved = project()
      declare(item())
      await update(resolved)
      await run(resolved, `INSERT INTO item (id, name) VALUES ('a', 'x')`)
      declare(item().replace('item: {', `widget: { renamedFrom: 'thing',`))
      const tables = await update(resolved, true)
      assert.match(tables.refusals.join(), /item would be dropped/)
      declare(
        item(`title: { type: 'text', renamedFrom: 'label' }`).replace(
          `name: { type: 'text', required: true },`,
          ''
        )
      )
      const columns = await update(resolved, true)
      assert.match(columns.refusals.join(), /item\.name would be dropped/)
      assert.equal((await query(resolved, 'SELECT * FROM item')).length, 1)
    })

    test('a list of names carries over a database that missed any of them', async () => {
      const column = (from: string) =>
        `columns: { id: { type: 'key', primaryKey: true }, title: { type: 'text', required: true, renamedFrom: ${from} } }`
      const today = `widget: { renamedFrom: ['thing', 'item'], ${column(`['label', 'name']`)} }`
      const resolved = project()
      declare(item(), item().replace('item:', 'junk:'))
      await update(resolved)
      await run(resolved, `INSERT INTO item (id, name) VALUES ('a', 'kept')`)
      declare(today)
      const first = await update(resolved)
      assert.deepEqual(first.refusals, [])
      assert.deepEqual(
        first.destructive.map(({ table }) => table),
        ['junk']
      )
      assert.deepEqual((await update(resolved, true)).refusals, [])
      assert.deepEqual(await query(resolved, 'SELECT id, title FROM widget'), [
        { id: 'a', title: 'kept' },
      ])
      const again = await update(resolved)
      assert.deepEqual([again.written, again.notes], [[], []])
    })

    test('a list of names none of which was ever here is a new table, and a drop is only a drop', async () => {
      const resolved = project()
      declare(item(), item().replace('item:', 'junk:'))
      await update(resolved)
      declare(
        item(`caption: { type: 'text', renamedFrom: ['label'] }`),
        item().replace('item: {', `widget: { renamedFrom: ['thing'],`)
      )
      const result = await update(resolved, true)
      assert.deepEqual(result.refusals, [])
      assert.ok(await columnsOf(resolved, 'widget'))
      assert.equal(await columnsOf(resolved, 'junk'), undefined)
    })

    test('a renamed column takes its key, its indexes and the references to it along', async () => {
      const tables = (names: {
        table: string
        key: string
        code: string
        parent: string
        stamp: string
        from?: boolean
      }) => {
        const was = (old: string) =>
          names.from ? `, renamedFrom: ['${old}']` : ''
        return `${names.table}: { ${names.from ? `renamedFrom: ['item'], ` : ''}columns: {
          ${names.key}: { type: 'key', primaryKey: true${was('id')} },
          ${names.code}: { type: 'text', required: true, unique: true, index: true${was('code')} },
          ${names.parent}: { type: 'key', references: '${names.table}.${names.key}', onDelete: 'cascade'${was('parent')} },
          ${names.stamp}: { type: 'timestamp', default: { now: true }, onUpdate: { now: true }${was('changed')} },
          place: { type: 'text' },
        }, unique: [['${names.code}', 'place']], indexes: [{ columns: ['place', '${names.parent}'] }, { columns: ['${names.code}', 'place'], name: 'mine' }] }`
      }
      const old = {
        table: 'item',
        key: 'id',
        code: 'code',
        parent: 'parent',
        stamp: 'changed',
      }
      const renamed = {
        key: 'ref',
        code: 'label',
        parent: 'above',
        stamp: 'touched',
      }
      const objects = async (resolved: ResolvedDb) =>
        (
          await query(
            resolved,
            resolved.dialect === 'sqlite'
              ? `select name from sqlite_master where type in ('index', 'trigger') and name not like 'sqlite_%'`
              : `select indexname as name from pg_indexes where schemaname = 'public' and tablename <> 'sql_migrations'
                 union all select conname from pg_constraint where contype = 'f'
                 union all select tgname from pg_trigger where not tgisinternal`
          )
        )
          .map((row) => String(row.name))
          .sort()

      for (const table of ['item', 'thing']) {
        const today = { ...renamed, table }
        rmSync(root, { recursive: true, force: true })
        const fresh = project()
        declare(tables(today))
        assert.deepEqual((await update(fresh)).refusals, [])
        const expected = await objects(fresh)

        rmSync(root, { recursive: true, force: true })
        const resolved = project()
        declare(
          tables(old),
          `other: { columns: { id: { type: 'key', primaryKey: true }, item: { type: 'key', references: 'item.id' } } }`
        )
        assert.deepEqual((await update(resolved)).refusals, [])
        await run(
          resolved,
          `INSERT INTO item (id, code, place) VALUES ('a', 'one', 'here')`
        )
        await run(resolved, `INSERT INTO other (id, item) VALUES ('o', 'a')`)

        const now = tables({ ...today, from: true })
        declare(
          table === 'item' ? now.replace(`renamedFrom: ['item'], `, '') : now,
          `other: { columns: { id: { type: 'key', primaryKey: true }, item: { type: 'key', references: '${table}.ref' } } }`
        )
        const result = await update(resolved)
        assert.deepEqual([result.refusals, result.destructive], [[], []])
        assert.deepEqual(
          (await objects(resolved)).filter((n) => !n.startsWith('other_')),
          expected
        )
        assert.deepEqual(
          await query(resolved, `SELECT ref, label, place FROM ${table}`),
          [{ ref: 'a', label: 'one', place: 'here' }]
        )
        await assert.rejects(
          run(
            resolved,
            `INSERT INTO ${table} (ref, label, place) VALUES ('b', 'one', 'there')`
          )
        )
        await run(resolved, `UPDATE ${table} SET touched = '2020-01-01'`)
        await run(resolved, `UPDATE ${table} SET place = 'there'`)
        const [row] = await query(
          resolved,
          `SELECT count(*) AS n FROM ${table} WHERE touched > '2021-01-01'`
        )
        assert.equal(Number(row!.n), 1)
        assert.deepEqual((await update(resolved)).written, [])
      }
    })

    test('names that are too long or change places are carried over once', async () => {
      const long = 'firstLongColumnNameThatGoesOnForTheSakeOfLength'
      const text = (name: string, from?: string) =>
        `${name}: { type: 'text'${from ? `, renamedFrom: ['${from}']` : ''} }`
      const stamp = (name: string, from?: string) =>
        `${name}: { type: 'timestamp', onUpdate: { now: true }${from ? `, renamedFrom: ['${from}']` : ''} }`
      const table = (columns: string[], ...indexes: string[]) =>
        `item: { columns: { id: { type: 'key', primaryKey: true }, ${columns.join()} }, indexes: [${indexes.map((i) => `{ columns: ${i} }`).join()}] }`
      const objects = async (resolved: ResolvedDb) =>
        (
          await query(
            resolved,
            resolved.dialect === 'sqlite'
              ? `select name from sqlite_master where type in ('index', 'trigger') and tbl_name = 'item' and name not like 'sqlite_%'`
              : `select indexname as name from pg_indexes where tablename = 'item'
                 union all select tgname from pg_trigger where not tgisinternal`
          )
        )
          .map((row) => String(row.name))
          .sort()
      const cases = [
        {
          old: table(
            [text('short'), text('other'), stamp(long)],
            `['short', 'other']`
          ),
          today: (was: (name: string) => string | undefined) =>
            table(
              [
                text(`${long}Too`, was('short')),
                text('other'),
                stamp('at', was(long)),
              ],
              `['${long}Too', 'other']`
            ),
        },
        {
          old: table(
            [text('a'), text('b'), text('cD'), text('d')],
            `['a', 'd']`,
            `['b', 'cD']`
          ),
          today: (was: (name: string) => string | undefined) =>
            table(
              [
                text('bC', was('a')),
                text('b'),
                text('cE', was('cD')),
                text('d'),
              ],
              `['bC', 'd']`,
              `['b', 'cE']`
            ),
        },
      ]
      for (const { old, today } of cases) {
        rmSync(root, { recursive: true, force: true })
        const fresh = project()
        declare(today(() => undefined))
        assert.deepEqual((await update(fresh)).refusals, [])
        const expected = await objects(fresh)
        const again = await update(fresh)
        assert.deepEqual([again.refusals, again.written], [[], []])

        rmSync(root, { recursive: true, force: true })
        const resolved = project()
        declare(old)
        await update(resolved)
        declare(today((name) => name))
        assert.deepEqual((await update(resolved)).refusals, [])
        assert.deepEqual(await objects(resolved), expected)
        const second = await update(resolved)
        assert.deepEqual([second.refusals, second.written], [[], []])
      }
    })

    test('a renamed table can lose its reference and the table it pointed at', async () => {
      const resolved = project()
      const link = `parent: { type: 'key', references: 'folder.id' }`
      declare(item().replace('item:', 'folder:'), item(link))
      await update(resolved)
      await run(resolved, `INSERT INTO folder (id, name) VALUES ('f', 'x')`)
      await run(
        resolved,
        `INSERT INTO item (id, name, parent) VALUES ('a', 'kept', 'f')`
      )
      declare(item().replace('item: {', `widget: { renamedFrom: ['item'],`))
      assert.deepEqual((await update(resolved, true)).refusals, [])
      assert.deepEqual(await query(resolved, 'SELECT id, name FROM widget'), [
        { id: 'a', name: 'kept' },
      ])
      assert.equal(await columnsOf(resolved, 'folder'), undefined)
    })

    test('a table made by hand under a listed name is not taken', async () => {
      const resolved = project()
      declare(item().replace('item:', 'other:'))
      await update(resolved)
      await run(resolved, 'CREATE TABLE item (id TEXT, recipe TEXT)')
      declare(
        item().replace('item:', 'other:'),
        item().replace('item: {', `widget: { renamedFrom: ['thing', 'item'],`)
      )
      assert.deepEqual((await update(resolved, true)).refusals, [])
      assert.deepEqual(await columnsOf(resolved, 'item'), ['id', 'recipe'])
      assert.ok(await columnsOf(resolved, 'widget'))
    })

    test('two of the listed names at once is refused', async () => {
      const resolved = project()
      declare(item(), item().replace('item:', 'thing:'))
      await update(resolved)
      declare(
        item().replace('item: {', `widget: { renamedFrom: ['thing', 'item'],`)
      )
      const { refusals } = await update(resolved, true)
      assert.match(refusals.join(), /cannot tell which one to keep/)
      assert.ok(await columnsOf(resolved, 'item'))
    })

    test('a table dropped by hand is let go of, and one made later is not ours', async () => {
      const resolved = project()
      declare(item(), item().replace('item:', 'scrap:'))
      await update(resolved)
      await run(resolved, 'DROP TABLE scrap')
      declare(item())
      await update(resolved)
      await run(resolved, 'CREATE TABLE scrap (mine TEXT)')
      assert.deepEqual((await update(resolved)).destructive, [])
    })

    test('a table goes together with the column that pointed at it', async () => {
      const resolved = project()
      const parent = item().replace('item:', 'parent:')
      declare(
        parent,
        item(`parentId: { type: 'key', references: 'parent.id' }`)
      )
      await update(resolved)
      declare(item())
      const { refusals } = await update(resolved, true)
      assert.deepEqual(refusals, [])
      assert.equal(await columnsOf(resolved, 'parent'), undefined)
    })

    test('a table the runtime took over is not dropped', async () => {
      const resolved = project()
      handWritten(
        resolved,
        '-- pikku:tables taken\nCREATE TABLE taken (id TEXT);'
      )
      const plan = await planDeclaredTables(
        planTarget(resolved),
        null,
        [
          {
            name: 'pikku-runtime',
            origin: 'the runtime',
            desired: { tables: new Map([['taken', new Map()]]), sql: '' },
          },
        ],
        { materialize: materializeWith(resolved) }
      )
      assert.deepEqual(plan!.destructive, [])
    })
  })
}

describe('db update on sqlite, with other rows around', () => {
  const { project, query } = engines.sqlite

  test('a drop that would take rows of another table is refused', async () => {
    const resolved = project()
    declare(item(), item().replace('item:', 'parent:'))
    await update(resolved)
    await run(resolved, `INSERT INTO parent (id, name) VALUES ('p', 'x')`)
    await run(
      resolved,
      'CREATE TABLE mine (id TEXT, p TEXT REFERENCES parent(id) ON DELETE CASCADE)'
    )
    await run(resolved, `INSERT INTO mine VALUES ('m', 'p')`)
    declare(item())
    const { refusals } = await update(resolved, true)
    assert.match(refusals.join(), /mine\.p still has a foreign key to it/)
    assert.equal((await query(resolved, 'SELECT * FROM mine')).length, 1)
  })

  test('a runtime table with rows gains a date it had not', async () => {
    const resolved = project()
    declare(item())
    const services = new Set(['deploymentService'])
    const all = () =>
      updateDatabase(resolved, root, ['src'], logger, [], services, {})
    await all()
    await run(resolved, 'ALTER TABLE pikku_deployments DROP COLUMN created_at')
    const required = (
      await query(resolved, 'PRAGMA table_info(pikku_deployments)')
    ).filter((c) => c.notnull && c.dflt_value === null)
    await run(
      resolved,
      `INSERT INTO pikku_deployments (${required.map((c) => c.name).join()}) VALUES (${required.map(() => "'1'").join()})`
    )
    assert.equal((await all()).written.length, 1)
    const [row] = await query(
      resolved,
      'SELECT created_at FROM pikku_deployments'
    )
    assert.match(String(row!.created_at), /^\d{4}-/)
    // The default of the table as it is made, not the moment of the update.
    await run(
      resolved,
      `UPDATE pikku_deployments SET created_at = '2020-01-01 00:00:00'`
    )
    const [trigger] = await query(
      resolved,
      `SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'pikku_deployments'`
    )
    assert.match(String(trigger!.sql), /SET created_at = CURRENT_TIMESTAMP/)
    await new Promise((done) => setTimeout(done, 1100))
    await run(
      resolved,
      `INSERT INTO pikku_deployments (${required.map((c) => c.name).join()}) VALUES (${required.map(() => "'2'").join()})`
    )
    const literal = /= '([^']+)'/.exec(String(trigger!.sql))![1]!
    const newest = await query(
      resolved,
      'SELECT max(created_at) AS at FROM pikku_deployments'
    )
    assert.ok(String(newest[0]!.at) > literal)
  })

  test('it waits for another writer', async () => {
    const resolved = project()
    declare(item())
    await update(resolved)
    declare(item(`note: { type: 'text' }`))
    const holder = spawn('bun', [
      '-e',
      `const {Database}=require('bun:sqlite');const db=new Database(${JSON.stringify((resolved as { dbFile: string }).dbFile)});db.exec('BEGIN IMMEDIATE');console.log('held');await Bun.sleep(700);db.exec('COMMIT')`,
    ])
    await once(holder.stdout, 'data')
    assert.equal((await update(resolved)).written.length, 1)
  })
})

describe('db update on postgres, with another schema around', () => {
  test('a table the connection sees in another schema is known to be there', async () => {
    const resolved = engines.postgres.project()
    await run(resolved, 'CREATE SCHEMA app')
    await run(resolved, 'CREATE TABLE app.item (id TEXT)')
    const seen = await withPostgresClient(
      resolved as ResolvedPostgresDb,
      async (client) => {
        await client.query('SET search_path TO public, app')
        return withLiveDatabase(
          { dialect: 'postgres', client },
          async ({ elsewhere, currentSchema }) => [
            elsewhere.get('item'),
            currentSchema,
          ],
          () => false
        )
      }
    )
    assert.deepEqual(seen, ['app', 'public'])
  })

  test('the history is read and written in one place, whatever schema is first', async () => {
    const resolved = engines.postgres.project()
    await run(resolved, 'CREATE SCHEMA app')
    await run(resolved, 'CREATE TABLE app.sql_migrations (name TEXT)')
    const own = { ...resolved, schema: 'app' } as ResolvedDb
    declare(item())
    assert.equal((await update(own)).written.length, 1)
    const rows = await engines.postgres.query(
      resolved,
      'SELECT name FROM public.sql_migrations'
    )
    assert.ok(rows.some((row) => String(row.name).endsWith('-app-tables')))
    declare(item().replace('item:', 'other:'))
    assert.match((await update(own)).destructive[0]!.what, /DROP TABLE item/)
  })

  test('apps with a schema each do not read what the other declared', async () => {
    const resolved = engines.postgres.project()
    const { query } = engines.postgres
    const app = (schema: string) => ({ ...resolved, schema }) as ResolvedDb
    await run(resolved, 'CREATE SCHEMA a')
    await run(resolved, 'CREATE SCHEMA b')
    declare(item())
    await update(app('b'))
    await run(resolved, `INSERT INTO b.item (id, name) VALUES ('1', 'kept')`)
    declare(item().replace('item:', 'other:'))
    await update(app('a'))

    declare(item('', `renamedFrom: ['item']`).replace('item:', 'thing:'))
    assert.deepEqual((await update(app('b'))).refusals, [])
    assert.deepEqual(await query(resolved, 'SELECT * FROM b.thing'), [
      { id: '1', name: 'kept' },
    ])
    declare(item())
    assert.deepEqual(
      (await update(app('b'))).destructive.map(({ table }) => table),
      ['thing']
    )
  })

  test('a table, an index of the same name elsewhere is not ours', async () => {
    const { project } = engines.postgres
    const resolved = project()
    await run(resolved, 'CREATE SCHEMA other')
    await run(resolved, 'CREATE TABLE other.item (id TEXT, name TEXT)')
    declare(item())
    assert.equal((await update(resolved)).written.length, 1)
    assert.ok(await columnsOf(resolved, 'item'))
    declare(item(`note: { type: 'text' }`))
    await update(resolved)
    assert.ok((await columnsOf(resolved, 'item'))!.includes('note'))
    assert.ok(!(await columnsOf(resolved, 'other.item'))!.includes('note'))
  })
})

describe('db update against the rows on postgres', () => {
  test('a generated check is still known after an unchanged update and lost files', async () => {
    const { project } = engines.postgres
    const resolved = project()
    const bounded = item(
      `qty: { type: 'integer', required: true }`,
      `checks: { big: { kind: 'atLeast', left: { kind: 'column', name: 'qty' }, right: 5 } }`
    )
    declare(bounded)
    await generateMigrations(resolved, root, ['src'], logger, [], new Set())
    await migrateAndCodegen(resolved)
    for (const file of readdirSync(resolved.migrationsDir)) {
      rmSync(join(resolved.migrationsDir, file))
    }
    await update(resolved)
    declare(item(`qty: { type: 'integer', required: true }`))
    assert.deepEqual((await update(resolved)).refusals, [])
    await run(resolved, `INSERT INTO item (id, name, qty) VALUES ('a', 'b', 1)`)
  })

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
