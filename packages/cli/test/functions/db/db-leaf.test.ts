import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  dbLeafFile,
  ensureDbLeaf,
  serializeDbLeaf,
} from '../../../src/functions/db/db-leaf.js'
import { loadTableDeclaration } from '../../../src/functions/db/table-declaration.js'

// Under the package, so `@pikku/core` resolves the way it does in an app.
const parent = join(import.meta.dirname, '..', '..', '..', '.tmp-db-leaf')
let root: string

const project = () => {
  mkdirSync(parent, { recursive: true })
  root = mkdtempSync(join(parent, 'app-'))
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'app',
      type: 'module',
      imports: {
        '#pikku/*.js': './.pikku/*.ts',
        '#pikku/*': './.pikku/*/index.ts',
      },
    })
  )
  return root
}

afterEach(() => rmSync(parent, { recursive: true, force: true }))

describe('#pikku/db leaf', () => {
  test('forwards @pikku/core/db', () => {
    const content = serializeDbLeaf()
    assert.match(content, /^export \* from '@pikku\/core\/db'$/m)
    assert.match(content, /#pikku\/db/)
  })

  test('is written into <outDir>/db/index.ts and is idempotent', () => {
    const outDir = join(project(), '.pikku')
    const file = ensureDbLeaf(outDir)
    assert.equal(file, dbLeafFile(outDir))
    assert.equal(readFileSync(file, 'utf8'), serializeDbLeaf())
    const before = statSync(file).mtimeMs
    ensureDbLeaf(outDir)
    assert.equal(statSync(file).mtimeMs, before)
  })

  test('a tables.ts importing #pikku/db loads on a tree with no .pikku', async () => {
    const dir = project()
    mkdirSync(join(dir, 'db'))
    writeFileSync(
      join(dir, 'db', 'tables.ts'),
      `import { defineTables, type ColumnAnnotation } from '#pikku/db'
const note: ColumnAnnotation = { description: 'hello' }
export const tables = defineTables({
  item: { columns: { id: { type: 'key', primaryKey: true }, name: { type: 'text', required: true, ...note } } },
})
`
    )
    const outDir = join(dir, '.pikku')
    assert.equal(existsSync(outDir), false)
    const loaded = await loadTableDeclaration(dir, outDir)
    assert.deepEqual(Object.keys(loaded!.schema.tables), ['item'])
    assert.equal(existsSync(dbLeafFile(outDir)), true)
  })

  test('a redirected outDir still loads: the alias keeps pointing at .pikku', async () => {
    const dir = project()
    mkdirSync(join(dir, 'db'))
    writeFileSync(
      join(dir, 'db', 'tables.ts'),
      `import { defineTables } from '#pikku/db'
export const tables = defineTables({
  item: { columns: { id: { type: 'key', primaryKey: true } } },
})
`
    )
    const unit = join(dir, 'unit', '.pikku')
    const loaded = await loadTableDeclaration(dir, unit)
    assert.deepEqual(Object.keys(loaded!.schema.tables), ['item'])
    assert.equal(existsSync(dbLeafFile(unit)), true)
    assert.equal(existsSync(dbLeafFile(join(dir, '.pikku'))), true)
  })

  test('a project with no db/tables.ts gets no leaf from the load', async () => {
    const dir = project()
    assert.equal(await loadTableDeclaration(dir, join(dir, '.pikku')), null)
    assert.equal(existsSync(join(dir, '.pikku')), false)
  })
})
