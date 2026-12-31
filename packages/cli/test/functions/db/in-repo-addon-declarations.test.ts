import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  computeDeclaredTablesDrift,
  generateMigrations,
  migrateAndCodegen,
  resolveDb,
  type ResolvedDb,
} from '../../../src/functions/db/local-db.js'
import {
  inRepoAddonRoot,
  loadMergedDeclaration,
  type AddonDeclaration,
} from '../../../src/functions/db/addon-declarations.js'

// Under the package, so the addon's `#pikku/addon/db` reaches `@pikku/core`
// the way it does in a real workspace.
const parent = join(import.meta.dirname, '..', '..', '..', '.tmp-in-repo-addon')
let root: string
const logger = { error: (msg: string) => assert.fail(msg) }

const PKG = '@project/labels'
const wired: AddonDeclaration[] = [{ package: PKG, name: 'labels' }]
const ARTIFACT = join('.pikku', 'addon', 'db', 'pikku-db-meta.gen.json')

beforeEach(() => {
  mkdirSync(parent, { recursive: true })
  root = mkdtempSync(join(parent, 'project-'))
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'app', type: 'module', private: true })
  )
  mkdirSync(join(root, 'db'), { recursive: true })
  writeFileSync(
    join(root, 'db', 'tables.ts'),
    `export const tables = { box: { columns: { id: { type: 'key', primaryKey: true } } } }\n`
  )
})
afterEach(() => rmSync(parent, { recursive: true, force: true }))

/**
 * A workspace addon at `packages/labels`, linked into the project's
 * node_modules the way bun links a workspace package, and never built: no
 * `.pikku` anywhere, as on a fresh copy of the repository.
 */
const workspaceAddon = (tablesSource?: string): string => {
  const dir = join(root, 'packages', 'labels')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: PKG,
      type: 'module',
      private: true,
      imports: {
        '#pikku/*.js': './.pikku/*.ts',
        '#pikku/*': './.pikku/*/index.ts',
      },
      exports: { '.': './src/index.ts', './.pikku/*': './.pikku/addon/*' },
    })
  )
  writeFileSync(
    join(dir, 'pikku.config.json'),
    JSON.stringify({ tsconfig: './tsconfig.json', addon: {} })
  )
  if (tablesSource) {
    mkdirSync(join(dir, 'db'), { recursive: true })
    writeFileSync(join(dir, 'db', 'tables.ts'), tablesSource)
  }
  mkdirSync(join(root, 'node_modules', '@project'), { recursive: true })
  symlinkSync(dir, join(root, 'node_modules', '@project', 'labels'), 'dir')
  return dir
}

const LABEL_TABLES = (
  table: string
) => `import { defineTables } from '#pikku/addon/db'
export const tables = defineTables({
  ${table}: {
    columns: {
      id: { type: 'key', primaryKey: true },
      name: { type: 'text', required: true },
    },
  },
})
`

const resolved = (): ResolvedDb =>
  resolveDb({ sqliteDb: 'dev.db' }, root, join(root, '.pikku'))!

describe('an in-repo addon that has not been built', () => {
  test('is recognised by its source directory, through the workspace link', () => {
    const dir = workspaceAddon()
    assert.equal(inRepoAddonRoot(root, wired[0]!), dir)
  })

  test('with no tables: its declaration is written as {} and migrate runs', async () => {
    const dir = workspaceAddon()
    assert.equal(existsSync(join(dir, '.pikku')), false)
    await generateMigrations(
      resolved(),
      root,
      ['src'],
      logger,
      wired,
      new Set()
    )
    await migrateAndCodegen(resolved(), { addons: wired })
    assert.deepEqual(JSON.parse(readFileSync(join(dir, ARTIFACT), 'utf8')), {})
    const drift = await computeDeclaredTablesDrift(resolved(), wired)
    assert.equal(drift.pending, false)
  })

  test('with defineTables tables: they join the merged declaration and are created', async () => {
    const dir = workspaceAddon(LABEL_TABLES('labelsItem'))
    const merged = await loadMergedDeclaration(
      root,
      join(root, '.pikku'),
      wired
    )
    assert.deepEqual(Object.keys(merged!.schema.tables), ['box', 'labelsItem'])
    assert.deepEqual(
      Object.keys(JSON.parse(readFileSync(join(dir, ARTIFACT), 'utf8'))),
      ['labelsItem']
    )

    const generated = await generateMigrations(
      resolved(),
      root,
      ['src'],
      logger,
      wired,
      new Set()
    )
    assert.deepEqual(generated.refusals, [])
    const sql = generated.written
      .map((w) => readFileSync(w.file, 'utf8'))
      .join('\n')
    assert.match(sql, /create table "labels_item"/)
    await migrateAndCodegen(resolved(), { addons: wired })
    const drift = await computeDeclaredTablesDrift(resolved(), wired)
    assert.equal(drift.pending, false)
    assert.deepEqual(drift.destructive, [])
  })

  test('a table without the wired prefix is still refused', async () => {
    workspaceAddon(LABEL_TABLES('item'))
    await assert.rejects(
      loadMergedDeclaration(root, join(root, '.pikku'), wired),
      /declares tables without its prefix 'labels_': item/
    )
  })

  test('handwritten SQL without db/tables.ts gets the addon publishing error', async () => {
    const dir = workspaceAddon()
    mkdirSync(join(dir, 'db', 'sqlite'), { recursive: true })
    writeFileSync(
      join(dir, 'db', 'sqlite', '0001-labels.sql'),
      'CREATE TABLE labels_item (id TEXT PRIMARY KEY);\n'
    )
    await assert.rejects(
      loadMergedDeclaration(root, join(root, '.pikku'), wired),
      /0001-labels\.sql: addons cannot ship SQL by default\. .*db\/tables\.ts/
    )
    assert.equal(existsSync(join(dir, ARTIFACT)), false)
  })
})

describe('an installed addon that does not publish its declaration', () => {
  test('is still refused, and nothing is written into it', async () => {
    const dir = join(root, 'node_modules', '@project', 'labels')
    mkdirSync(join(dir, 'db'), { recursive: true })
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: PKG,
        type: 'module',
        exports: { './.pikku/*': './.pikku/addon/*' },
      })
    )
    writeFileSync(join(dir, 'pikku.config.json'), JSON.stringify({ addon: {} }))
    assert.equal(inRepoAddonRoot(root, wired[0]!), null)
    await assert.rejects(
      loadMergedDeclaration(root, join(root, '.pikku'), wired),
      /The '@project\/labels' addon does not publish \.pikku\/db\/pikku-db-meta\.gen\.json/
    )
    assert.equal(existsSync(join(dir, '.pikku')), false)
  })

  test('a workspace package linked from outside the project counts as installed', async () => {
    const outside = mkdtempSync(join(parent, 'outside-'))
    writeFileSync(
      join(outside, 'package.json'),
      JSON.stringify({
        name: PKG,
        type: 'module',
        exports: { './.pikku/*': './.pikku/addon/*' },
      })
    )
    mkdirSync(join(root, 'node_modules', '@project'), { recursive: true })
    symlinkSync(
      outside,
      join(root, 'node_modules', '@project', 'labels'),
      'dir'
    )
    await assert.rejects(
      loadMergedDeclaration(root, join(root, '.pikku'), wired),
      /does not publish/
    )
    assert.equal(existsSync(join(outside, '.pikku')), false)
  })
})
