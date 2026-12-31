import assert from 'node:assert/strict'
import { describe, test, beforeEach, afterEach } from 'node:test'
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dbReset } from '../../../src/functions/commands/db-reset.js'
import { dbSeed } from '../../../src/functions/commands/db-seed.js'
import { resolveDb } from '../../../src/functions/db/local-db.js'
import { loadSqliteRuntime } from '@pikku/migrator-sql/sqlite'
import { LocalVariablesService } from '@pikku/core/services'

/**
 * Drives the real command against a real sqlite database, so `--no-seed` is
 * proven by the rows that do or don't land rather than by a stub.
 *
 * The seed fixture is deliberately a plain `INSERT` with no `OR IGNORE`: reset
 * is the only path to it, and it always arrives at a database it has just
 * wiped, so a seed that could not survive being applied twice is correct.
 */
let root: string
let logs: string[]

const logger = {
  info: (msg: string) => logs.push(msg),
  warn: (msg: string) => logs.push(msg),
  error: (msg: string) => logs.push(msg),
  debug: () => {},
  diagnostic: () => {},
} as any

const config = () => ({
  rootDir: root,
  outDir: join(root, '.pikku'),
  runtimeDir: join(root, '.pikku-runtime'),
  sourceDirs: ['src'],
})

/** The services a reset is handed; `wired` stands in for the inspector's wired addons. */
const services = (wired: Record<string, { package: string }> = {}) => ({
  logger,
  config: config(),
  getInspectorState: async () => ({
    rpc: { wireAddonDeclarations: new Map(Object.entries(wired)) },
  }),
  variables: new LocalVariablesService({}),
})

const todoCount = async () => {
  const resolved = resolveDb({ sqliteDb: '.pikku-runtime/dev.db' }, root, root)!
  if (resolved.dialect !== 'sqlite') throw new Error('expected sqlite')
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(resolved.dbFile)
  try {
    const row = db.prepare('SELECT COUNT(*) AS c FROM todos').get() as {
      c: number
    }
    return row.c
  } finally {
    db.close()
  }
}

beforeEach(() => {
  logs = []
  root = mkdtempSync(join(tmpdir(), 'pikku-db-reset-'))
  mkdirSync(join(root, 'db', 'sqlite'), { recursive: true })
  mkdirSync(join(root, '.pikku-runtime'), { recursive: true })
  writeFileSync(
    join(root, 'db', 'sqlite', '0001-init.sql'),
    `CREATE TABLE todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL
);
`
  )
  writeFileSync(
    join(root, 'db', 'sqlite-dev-seed.sql'),
    `INSERT INTO todos (title) VALUES ('walk dog');
INSERT INTO todos (title) VALUES ('buy milk');
`
  )
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('pikku db reset', () => {
  for (const [name, command] of [
    ['reset', dbReset],
    ['seed', dbSeed],
  ] as const) {
    test(`db ${name} refuses a DATABASE_URL on another machine that the config does not name`, async () => {
      const url = 'postgres://app:hunter2@db.example.com/app'
      await assert.rejects(
        (command as any).func(
          {
            ...services(),
            variables: new LocalVariablesService({ DATABASE_URL: url }),
          },
          {}
        ),
        (error: Error) =>
          error.message.includes(
            `Refusing to ${name} a database that is not local`
          ) && !error.message.includes('hunter2')
      )
    })
  }

  test('migrates and seeds by default', async () => {
    await dbReset.func(services() as any, {} as any)

    assert.equal(await todoCount(), 2)
    assert.ok(
      logs.some((l) => l.includes('sqlite-dev-seed.sql')),
      `expected a seed log line, got:\n${logs.join('\n')}`
    )
  })

  test('--no-seed migrates without seeding', async () => {
    await dbReset.func(
      services() as any,
      {
        noSeed: true,
      } as any
    )

    assert.equal(await todoCount(), 0)
    assert.ok(
      logs.some((l) => l.includes('--no-seed, skipping the dev seed')),
      `expected the --no-seed log line, got:\n${logs.join('\n')}`
    )
    assert.ok(
      !logs.some((l) => l.includes('seeded')),
      `--no-seed still seeded:\n${logs.join('\n')}`
    )
  })

  test('a non-idempotent seed survives repeated resets', async () => {
    await dbReset.func(services() as any, {} as any)
    await dbReset.func(services() as any, {} as any)

    assert.equal(await todoCount(), 2)
  })
  /**
   * The seed step reports on the seed step. `pikku db reset` used to finish
   * with "database is empty" whenever no dev seed existed, which is a
   * conclusion about the database drawn from one step that did nothing — and
   * it is false the moment a migration carries the rows the deployed stage
   * needs, which is exactly where such rows belong.
   */
  test('a populating migration and no dev seed is not reported as an empty database', async () => {
    rmSync(join(root, 'db', 'sqlite-dev-seed.sql'))
    writeFileSync(
      join(root, 'db', 'sqlite', '0002-rows.sql'),
      `INSERT INTO todos (title) VALUES ('from a migration');\n`
    )

    await dbReset.func(services() as any, {} as any)

    assert.equal(await todoCount(), 1)
    assert.ok(
      !logs.some((l) => l.includes('database is empty')),
      `the database holds a migrated row, but reset called it empty:\n${logs.join('\n')}`
    )
    assert.ok(
      logs.some((l) => l.includes('no dev seed applied')),
      `expected the seed step to report on itself, got:\n${logs.join('\n')}`
    )
  })

  test('--no-seed reports the skipped step, not a verdict on the database', async () => {
    writeFileSync(
      join(root, 'db', 'sqlite', '0002-rows.sql'),
      `INSERT INTO todos (title) VALUES ('from a migration');\n`
    )

    await dbReset.func(services() as any, { noSeed: true } as any)

    assert.equal(await todoCount(), 1)
    assert.ok(
      !logs.some((l) => l.includes('empty')),
      `--no-seed called a migrated database empty:\n${logs.join('\n')}`
    )
  })

  test('a connection held across the reset, as pikku dev holds one, can still write', async () => {
    await dbReset.func(services() as any, {} as any)
    const resolved = resolveDb(
      { sqliteDb: '.pikku-runtime/dev.db' },
      root,
      root
    )!
    if (resolved.dialect !== 'sqlite') throw new Error('expected sqlite')
    const runtime = await loadSqliteRuntime()
    const held = runtime.open(resolved.dbFile)
    try {
      await dbReset.func(services() as any, { noSeed: true } as any)
      held.prepare(`INSERT INTO todos (title) VALUES ('after reset')`).run()
      assert.equal(await todoCount(), 1)
    } finally {
      held.close()
    }
  })

  test('it reads the wired addons, so their annotations reach the sidecar', async () => {
    const dir = join(root, 'node_modules', 'addon-labels')
    mkdirSync(join(dir, '.pikku', 'db'), { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'addon-labels', version: '1.0.0' })
    )
    writeFileSync(
      join(dir, '.pikku', 'db', 'pikku-db-meta.gen.json'),
      JSON.stringify({
        labelsItem: {
          columns: {
            id: { type: 'key', primaryKey: true },
            owner: { type: 'text', security: 'pii' },
          },
        },
      })
    )

    await dbReset.func(
      services({ labels: { package: 'addon-labels' } }) as any,
      { noSeed: true } as any
    )

    const sidecar = JSON.parse(
      readFileSync(join(root, 'db', 'annotations.gen.json'), 'utf8')
    )
    assert.equal(sidecar.labels_item?.owner?.security, 'pii')
  })
})
