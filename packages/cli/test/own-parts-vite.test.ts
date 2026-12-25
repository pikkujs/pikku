import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { explainProject } from '../src/functions/validate/validate.js'
import { findOwnParts } from '../src/oxlint/find-own-parts.js'
import { ownParts } from '../src/own-parts-vite.js'

const withApp = async (run: (root: string) => Promise<void>) => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-own-parts-'))
  try {
    await mkdir(join(root, 'src/chart'), { recursive: true })
    await writeFile(
      join(root, 'src/chart/Bar.tsx'),
      'const glob = \'**/*.tsx\'\n// own-part: the bar is a length\n// in time\nexport const Bar = () => <i className="h-2" />\n'
    )
    await writeFile(join(root, 'src/Page.tsx'), 'export const Page = 1\n')
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('finds each reason, its file and the code it is for', () =>
  withApp(async (root) => {
    assert.deepEqual(await findOwnParts(root), [
      {
        file: 'src/chart/Bar.tsx',
        line: 2,
        why: 'the bar is a length in time',
        code: 'export const Bar = () => <i className="h-2" />',
      },
    ])
  }))

test('writes the list at the start and again when a file changes', () =>
  withApp(async (root) => {
    const plugin = ownParts()
    plugin.configResolved({ root })
    await plugin.buildStart()
    const list = () => readFile(join(root, '.pikku/own-parts.md'), 'utf8')
    assert.match(await list(), /1 part in 1 file not made/)
    assert.match(await list(), /`src\/chart\/Bar\.tsx:2`/)

    const page = join(root, 'src/Page.tsx')
    await writeFile(
      page,
      '// own-part: a map\nexport const a = <canvas className="m" />\n'
    )
    await plugin.watchChange(page)
    assert.match(await list(), /2 parts in 2 files/)
    assert.match(await list(), /\*\*a map\*\*/)
  }))

test('validate explains the whole workspace from anywhere inside it', () =>
  withApp(async (root) => {
    await writeFile(join(root, 'package.json'), '{ "workspaces": ["src"] }')
    const { ok, ownParts } = await explainProject(join(root, 'src/chart'))
    assert.equal(ok, true)
    assert.deepEqual(
      ownParts?.map((p) => `${p.file}: ${p.why}`),
      ['src/chart/Bar.tsx: the bar is a length in time']
    )
  }))

test('a folder that is not there does not stop a build', () =>
  withApp(async (root) => {
    const plugin = ownParts({ dirs: ['nowhere'] })
    plugin.configResolved({ root })
    await plugin.buildStart()
    const list = await readFile(join(root, '.pikku/own-parts.md'), 'utf8')
    assert.match(list, /0 parts in 0 files/)
  }))
