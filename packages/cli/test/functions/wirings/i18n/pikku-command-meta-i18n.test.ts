import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  englishHash,
  readEnglishMeta,
  resolveAddonMetaDir,
  withoutFindings,
} from '../../../../src/functions/wirings/i18n/pikku-command-meta-i18n.js'

describe('withoutFindings', () => {
  test('drops the refused keys and the branches they leave empty', () => {
    const tree = {
      function: {
        getUsr: { title: 'x' },
        getUser: { title: 'Benutzer', titel: 'y' },
      },
      secret: { GONE: { description: 'z' } },
    }
    assert.deepEqual(
      withoutFindings(tree, [
        { path: ['function', 'getUsr'] },
        { path: ['function', 'getUser', 'titel'] },
        { path: ['secret', 'GONE', 'description'] },
      ]),
      { function: { getUser: { title: 'Benutzer' } } }
    )
    assert.equal(tree.function.getUsr.title, 'x', 'the input was mutated')
  })
})

describe('englishHash', () => {
  test('is the first 12 hex digits of the sha256 of the English', () => {
    assert.equal(englishHash('Get user'), englishHash('Get user'))
    assert.match(englishHash('Get user'), /^[0-9a-f]{12}$/)
    assert.notEqual(englishHash('Get user'), englishHash('Get users'))
  })
})

describe('reading the English an override is checked against', () => {
  let root: string

  before(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'pikku-meta-i18n-cli-')))
    const pkg = join(root, 'node_modules', '@x', 'greeter')
    const built = join(pkg, 'dist', '.pikku', 'addon')
    await mkdir(join(built, 'function'), { recursive: true })
    await mkdir(join(built, 'console'), { recursive: true })
    await writeFile(join(root, 'package.json'), '{"name":"app"}')
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: '@x/greeter',
        exports: { './.pikku/*': './dist/.pikku/addon/*' },
      })
    )
    await writeFile(
      join(built, 'function', 'pikku-functions-meta.gen.json'),
      JSON.stringify({ wave: { pikkuFuncId: 'wave' } })
    )
    await writeFile(
      join(built, 'function', 'pikku-functions-meta-verbose.gen.json'),
      JSON.stringify({ wave: { pikkuFuncId: 'wave', title: 'Wave' } })
    )
    await writeFile(
      join(built, 'console', 'pikku-addon-meta.gen.json'),
      JSON.stringify({
        nodes: { wave: { displayName: 'Wave', category: 'Fun' } },
      })
    )
  })

  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  test("resolves an add-on's meta through its ./.pikku/* export", () => {
    assert.equal(
      resolveAddonMetaDir(root, '@x/greeter'),
      join(root, 'node_modules', '@x', 'greeter', 'dist', '.pikku', 'addon')
    )
    assert.equal(resolveAddonMetaDir(root, '@x/missing'), undefined)
  })

  test('reads the verbose meta, nodes included, and empty kinds as empty', async () => {
    const english = await readEnglishMeta(
      resolveAddonMetaDir(root, '@x/greeter')!
    )
    assert.equal(english.function?.wave?.title, 'Wave')
    assert.equal(english.node?.wave?.category, 'Fun')
    assert.deepEqual(english.secret, {})
  })
})
