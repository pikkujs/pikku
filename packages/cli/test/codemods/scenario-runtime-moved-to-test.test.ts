import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scenarioRuntimeMovedToTest } from '../../src/codemods/scenario-runtime-moved-to-test.js'
import { runCodemods } from '../../src/codemods/run-codemods.js'

const run = (source: string) =>
  scenarioRuntimeMovedToTest.transform(source, 'a.ts')

describe('scenario-runtime-moved-to-test', () => {
  test('moves imports, type imports, exports and dynamic imports', () => {
    const out = run(`import { a } from '@pikku/core/scenario'
import type { B } from "@pikku/core/scenario/coverage"
export { c } from '@pikku/core/services/file-scenario-run-store'
const d = await import('@pikku/core/scenario')
`)
    assert.equal(
      out,
      `import { a } from '@pikku/test/scenario'
import type { B } from "@pikku/test/scenario/coverage"
export { c } from '@pikku/test/scenario/run-store'
const d = await import('@pikku/test/scenario')
`
    )
  })

  test('leaves other modules, similar names and plain strings alone', () => {
    const source = `import { x } from '@pikku/core/virtual-user'
import { y } from '@pikku/core/scenario-extra'
const note = '@pikku/core/scenario'
`
    assert.equal(run(source), source)
  })

  test('leaves a string inside an exported declaration alone', () => {
    const source = `export const moves = { '@pikku/core/scenario': 'x' }
export const name = '@pikku/core/scenario'
export function f() {
  return ['@pikku/core/scenario/coverage', load('@pikku/core/scenario')]
}
export default '@pikku/core/scenario'
`
    assert.equal(run(source), source)
  })

  test('moves an export-all and a type-position import', () => {
    assert.equal(
      run(`export * from '@pikku/core/scenario'
type A = typeof import('@pikku/core/scenario')
`),
      `export * from '@pikku/test/scenario'
type A = typeof import('@pikku/test/scenario')
`
    )
  })

  test('is safe to run again', () => {
    const once = run(`import { a } from '@pikku/core/scenario'\n`)
    assert.equal(run(once), once)
  })
})

describe('runCodemods', () => {
  const project = () => {
    const root = mkdtempSync(join(tmpdir(), 'codemods-'))
    mkdirSync(join(root, 'src'))
    writeFileSync(
      join(root, 'src/a.ts'),
      `import { a } from '@pikku/core/scenario'\n`
    )
    writeFileSync(join(root, 'src/b.ts'), `export const b = 1\n`)
    return root
  }

  test('reports without writing, and writes when asked', async () => {
    const root = project()
    const options = { rootDir: root, sourceDirs: ['src'] }
    const report = await runCodemods({ ...options, write: false })
    assert.deepEqual(report, [
      { file: 'src/a.ts', codemods: ['scenario-runtime-moved-to-test'] },
    ])
    assert.match(readFileSync(join(root, 'src/a.ts'), 'utf8'), /core\/scenario/)
    await runCodemods({ ...options, write: true })
    assert.match(
      readFileSync(join(root, 'src/a.ts'), 'utf8'),
      /@pikku\/test\/scenario/
    )
    assert.deepEqual(await runCodemods({ ...options, write: true }), [])
  })
})
