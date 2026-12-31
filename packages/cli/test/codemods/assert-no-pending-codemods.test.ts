import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertNoPendingCodemods } from '../../src/codemods/assert-no-pending-codemods.js'

const OLD = `import { a } from '@pikku/core/scenario'\n`

const project = (files: Record<string, string>) => {
  const rootDir = mkdtempSync(join(tmpdir(), 'pending-codemods-'))
  mkdirSync(join(rootDir, 'src'))
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(join(rootDir, 'src', name), source)
  }
  return { rootDir, sourceDirs: ['src'] }
}

describe('assertNoPendingCodemods', () => {
  test('names the files and the command, and writes nothing', async () => {
    const config = project({ 'a.ts': OLD })
    await assert.rejects(
      assertNoPendingCodemods(config),
      /src\/a\.ts \(scenario-runtime-moved-to-test\)[\s\S]*pikku update --update/
    )
    assert.equal(readFileSync(join(config.rootDir, 'src/a.ts'), 'utf8'), OLD)
  })

  test('passes current source, and leaves generated files to the generator', async () => {
    await assertNoPendingCodemods(
      project({
        'a.ts': `export const a = 1\n`,
        'b.gen.ts': OLD,
        'c.gen.d.ts': OLD,
      })
    )
  })
})
