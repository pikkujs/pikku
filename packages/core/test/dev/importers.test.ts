import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { registeringImporters } from '../../src/dev/importers.js'

test('what registers something and imports a changed file runs again, also through others', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'pikku-importers-')))
  const file = (name: string) => join(dir, name)
  try {
    await mkdir(file('lib'))
    await mkdir(file('node_modules'))
    const files = {
      'text.gen.ts': `export const text = 'one'`,
      'lib/helper.ts': `import { text } from '../text.gen.js'\nimport './loop.js'\nexport const help = () => text`,
      'lib/loop.ts': `import './helper.js'`,
      'direct.function.ts': `import { text } from './text.gen.js'\nexport const direct = pikkuFunc({ func: async () => text })`,
      'through.function.ts': `import { help } from './lib/helper.js'\nexport const through = pikkuSessionlessFunc<void, string>({ func: async () => help() })`,
      'other.function.ts': `export const other = pikkuFunc({ func: async () => 1 })`,
      'node_modules/x.ts': `import '../text.gen.js'\nwireHTTP({})`,
    }
    for (const [name, source] of Object.entries(files))
      await writeFile(file(name), source)
    const again = (...changed: string[]) =>
      registeringImporters(
        [dir],
        changed.map(file),
        (name) => name === 'node_modules'
      ).sort()
    assert.deepEqual(again('text.gen.ts'), [
      file('direct.function.ts'),
      file('through.function.ts'),
    ])
    assert.deepEqual(again('lib/helper.ts'), [file('through.function.ts')])
    assert.deepEqual(again('other.function.ts'), [])
    // One that changed itself is run already.
    assert.deepEqual(again('text.gen.ts', 'direct.function.ts'), [
      file('through.function.ts'),
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
