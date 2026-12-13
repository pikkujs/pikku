import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ErrorCode } from '@pikku/inspector'
import {
  englishHash,
  pikkuMetaI18n,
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

describe('pikkuMetaI18n', () => {
  let root: string
  let outDir: string

  const run = async (
    config: Record<string, unknown> = {}
  ): Promise<{
    error?: Error
    criticals: Array<[string, string]>
    warnings: Array<{ code: string; message: string }>
  }> => {
    const criticals: Array<[string, string]> = []
    const warnings: Array<{ code: string; message: string }> = []
    const logger = {
      critical: (code: string, message: string) =>
        criticals.push([code, message]),
      diagnostic: (d: { code: string; message: string }) => warnings.push(d),
      info() {},
      warn() {},
      error() {},
      debug() {},
    }
    try {
      await (pikkuMetaI18n as any).func(
        { logger, config: { rootDir: root, outDir, ...config } },
        undefined
      )
      return { criticals, warnings }
    } catch (error) {
      return { error: error as Error, criticals, warnings }
    }
  }
  const authored = (name: string, body: unknown) =>
    writeFile(
      join(root, 'i18n', name),
      typeof body === 'string' ? body : JSON.stringify(body)
    )

  before(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'pikku-meta-i18n-cmd-')))
  })
  after(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const reset = async () => {
    await rm(join(root, 'i18n'), { recursive: true, force: true })
    await rm(join(root, '.pikku'), { recursive: true, force: true })
    outDir = join(root, '.pikku')
    await mkdir(join(root, 'i18n'), { recursive: true })
    await mkdir(join(outDir, 'function'), { recursive: true })
    await writeFile(join(root, 'package.json'), '{"name":"app"}')
    await writeFile(
      join(outDir, 'function', 'pikku-functions-meta-verbose.gen.json'),
      JSON.stringify({ getUser: { pikkuFuncId: 'getUser', title: 'Get user' } })
    )
  }

  test('a file not named after a canonical locale is PKU382', async () => {
    await reset()
    await authored('de_AT.json', {})
    await authored('de-at.json', {})
    await authored('Not A Locale.json', {})
    const { error, criticals } = await run()
    assert.ok(error)
    assert.equal(criticals.length, 3)
    for (const [code] of criticals) {
      assert.equal(code, ErrorCode.META_I18N_INVALID_CATALOG)
    }
    assert.match(
      criticals.map((c) => c[1]).join('\n'),
      /rename the file to de-AT\.json/
    )
    assert.equal(existsSync(join(outDir, 'i18n', 'de-at.json')), false)
  })

  test('invalid JSON is PKU382', async () => {
    await reset()
    await authored('de.json', '{ nope')
    const { error, criticals } = await run()
    assert.ok(error)
    assert.equal(criticals[0]![0], ErrorCode.META_I18N_INVALID_CATALOG)
    assert.match(criticals[0]![1], /not valid JSON/)
  })

  test('an add-on that does not list i18n/ in "files" gets PKU383, a warning', async () => {
    await reset()
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'addon', files: ['dist'] })
    )
    await authored('de.json', { function: { getUser: { title: 'Benutzer' } } })
    const { error, warnings } = await run({ addon: { namespace: 'x' } })
    assert.equal(error, undefined)
    assert.equal(
      warnings.filter((w) => w.code === ErrorCode.META_I18N_NOT_PUBLISHED)
        .length,
      1
    )
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ name: 'addon', files: ['dist', 'i18n'] })
    )
    const again = await run({ addon: { namespace: 'x' } })
    assert.deepEqual(again.warnings, [])
  })

  test('only the per-unit deploy child prunes; any other --backend run still refuses an orphan', async () => {
    await reset()
    await authored('de.json', {
      function: {
        getUser: { title: 'Benutzer' },
        gone: { title: 'Weg' },
      },
    })
    const previous = process.env.PIKKU_DEPLOY_CODEGEN
    try {
      delete process.env.PIKKU_DEPLOY_CODEGEN
      const shared = await run({ backend: 'api' })
      assert.ok(shared.error, 'the shared pass must fail on a real orphan')
      assert.equal(shared.criticals[0]![0], ErrorCode.META_I18N_ORPHAN_OVERRIDE)

      process.env.PIKKU_DEPLOY_CODEGEN = '1'
      const child = await run({ backend: 'api' })
      assert.equal(child.error, undefined)
      assert.deepEqual(
        JSON.parse(await readFile(join(outDir, 'i18n', 'de.json'), 'utf-8')),
        { function: { getUser: { title: 'Benutzer' } } }
      )

      const noBackend = await run()
      assert.ok(noBackend.error, 'the flag alone is not a backend pass')
    } finally {
      if (previous === undefined) delete process.env.PIKKU_DEPLOY_CODEGEN
      else process.env.PIKKU_DEPLOY_CODEGEN = previous
    }
  })

  test('compiled files with no authored catalog are removed', async () => {
    await reset()
    await authored('de.json', { function: { getUser: { title: 'Benutzer' } } })
    await mkdir(join(outDir, 'i18n'), { recursive: true })
    await writeFile(join(outDir, 'i18n', 'fr.json'), '{}')
    const { error } = await run()
    assert.equal(error, undefined)
    assert.deepEqual(await readdir(join(outDir, 'i18n')), ['de.json'])

    await rm(join(root, 'i18n'), { recursive: true, force: true })
    await run()
    assert.equal(existsSync(join(outDir, 'i18n')), false)
  })
})
