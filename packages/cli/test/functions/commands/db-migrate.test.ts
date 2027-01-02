import { afterEach, beforeEach, describe, test } from 'bun:test'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalVariablesService } from '@pikku/core/services'
import { dbMigrate } from '../../../src/functions/commands/db-migrate.js'

let root: string
let worktree: string
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pikku-db-migrate-')))
  worktree = join(root, 'worktree')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const write = (file: string, content: string) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, content)
}

/** A project whose database has a table with a row, and a new migration that drops it. */
const project = async (createConfig: string) => {
  write(join(worktree, 'src', 'config.ts'), createConfig)
  const migrations = join(worktree, 'db', 'sqlite')
  write(
    join(migrations, '0001-old.sql'),
    `create table old (id text primary key);\ninsert into old values ('kept');\n`
  )
  await migrate({})
  write(
    join(migrations, '0002-drop-old.sql'),
    `-- pikku:destructive\ndrop table old;\n`
  )
}

const migrate = (
  data: Record<string, unknown>,
  env: Record<string, string> = {}
) =>
  (dbMigrate as any).func(
    {
      logger: { info() {}, warn() {}, error() {}, debug() {}, diagnostic() {} },
      config: {
        rootDir: worktree,
        outDir: join(worktree, '.pikku'),
        runtimeDir: join(worktree, '.pikku-runtime'),
        sourceDirs: ['src'],
      },
      getInspectorState: async () => ({
        rpc: { wireAddonDeclarations: new Map() },
      }),
      variables: new LocalVariablesService(env),
    },
    { localOnly: true, ...data },
    {}
  )

const hasOld = (file: string) => {
  const db = new Database(file, { readonly: true })
  try {
    return !!db.query(`select 1 from sqlite_master where name = 'old'`).get()
  } finally {
    db.close()
  }
}

describe('db migrate with DATABASE_URL', () => {
  const url = () => join(root, 'from-env.db')
  const setUp = () => {
    write(
      join(worktree, 'src', 'config.ts'),
      `export const createConfig = async () => ({ sqliteDb: 'dev.db' })\n`
    )
    write(
      join(worktree, 'db', 'sqlite', '0001-old.sql'),
      `create table old (id text primary key);\n`
    )
  }

  test('migrates the database pikku dev opens', async () => {
    setUp()
    await migrate({ localOnly: false }, { DATABASE_URL: url() })
    assert.equal(hasOld(url()), true)
    assert.equal(existsSync(join(worktree, 'dev.db')), false)
  })

  test('--localOnly keeps to the database in createConfig', async () => {
    setUp()
    await migrate({}, { DATABASE_URL: url() })
    assert.equal(hasOld(join(worktree, 'dev.db')), true)
    assert.equal(existsSync(url()), false)
  })

  test('refuses an address it cannot open, rather than pick another database', async () => {
    setUp()
    for (const address of ['https://db.example.com', 'libsql://db.example.com'])
      await assert.rejects(
        migrate({ localOnly: false }, { DATABASE_URL: address }),
        /remote database this command cannot open/
      )
    assert.equal(existsSync(join(worktree, '.pikku-runtime')), false)
  })
})

describe('db migrate --allowDestructiveInside', () => {
  test('applies a marked migration to a database inside the directory', async () => {
    await project(
      `export const createConfig = async () => ({ sqliteDb: 'dev.db' })\n`
    )
    await assert.rejects(migrate({}), /destructive/i)
    await migrate({ allowDestructiveInside: worktree })
    assert.equal(hasOld(join(worktree, 'dev.db')), false)
  })

  test('refuses it on a database outside the directory', async () => {
    await project(
      `export const createConfig = async () => ({ sqliteDb: '../shared.db' })\n`
    )
    await assert.rejects(
      migrate({ allowDestructiveInside: worktree }),
      /destructive/i
    )
    assert.equal(hasOld(join(root, 'shared.db')), true)
  })

  test('judges the database the config names here, whatever it is read from', async () => {
    // Like a config that loads a .env: only the process that migrates knows.
    write(join(worktree, '.env.json'), JSON.stringify({ db: '../shared.db' }))
    await project(
      `import { existsSync, readFileSync } from 'node:fs'
const file = new URL('../.env.json', import.meta.url)
export const createConfig = async () =>
  ({ sqliteDb: existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')).db : 'dev.db' })\n`
    )
    await assert.rejects(
      migrate({ allowDestructiveInside: worktree }),
      /destructive/i
    )
    assert.equal(hasOld(join(root, 'shared.db')), true)
  })
})
