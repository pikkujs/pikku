import { strict as assert } from 'assert'
import { after, before, describe, test } from 'node:test'
import fs from 'fs'
import os from 'os'
import path from 'path'

import {
  DEFAULT_STRIP_MANIFEST,
  globToRegExp,
  importSpecifiers,
  parseStripManifest,
  removeSnippetMarkers,
  stripTemplate,
  stripTemplateDir,
  TemplateStripError,
  type TemplateFiles,
} from '../src/strip.js'

const tree = (files: Record<string, string | undefined>): TemplateFiles =>
  new Map(Object.entries(files))

const shopPackageJson = JSON.stringify(
  {
    name: '@project/root',
    scripts: {
      prebuild: 'cd packages/functions && bunx --bun pikku all',
      build: "bun run --filter '*' --if-present build",
      dev: 'bun scripts/dev.mjs',
      test: 'cd packages/functions && bun test',
      'cli:help': 'bun packages/functions/bin/shop.gen.ts items --help',
      'azure:plan': 'pikku deploy plan --provider azure',
    },
  },
  null,
  2
)

const shop = () =>
  tree({
    'package.json': shopPackageJson,
    'pikku.config.json': undefined,
    'pikku.example.config.json': undefined,
    'apps/app/public/logo.png': undefined,
    'apps/app/src/examples/sdk.example.tsx':
      "import { api } from '../api'\nexport const x = api\n",
    'apps/app/src/api.ts': 'export const api = 1\n',
    'packages/functions/src/client-examples.ts':
      "import { pikkuFetch } from '#pikku/pikku-fetch.gen.js'\n",
    'packages/functions/src/lib/examples/core.example.ts':
      "import { getItem } from '../../functions/get-item.function.js'\n",
    'packages/functions/src/functions/get-item.function.ts': [
      "import { pikkuFunc } from '#pikku'",
      '',
      '// @snippet start getItem',
      'export const getItem = pikkuFunc({',
      '  // @snippet hide',
      '  internal: true,',
      '  // @snippet show',
      '  func: async () => 1,',
      '})',
      '// @snippet end getItem',
      '',
    ].join('\n'),
    'db/sqlite/0001-init.sql': [
      '-- @snippet start itemsTable',
      'CREATE TABLE items (id TEXT);',
      '-- @snippet end itemsTable',
      '',
    ].join('\n'),
  })

describe('stripTemplate with the default rules', () => {
  test('removes example files, client-examples.ts and pikku.example.config.json', () => {
    const { removed, files } = stripTemplate(shop())

    assert.deepEqual(removed, [
      'apps/app/src/examples/sdk.example.tsx',
      'packages/functions/src/client-examples.ts',
      'packages/functions/src/lib/examples/core.example.ts',
      'pikku.example.config.json',
    ])
    for (const file of removed) assert.equal(files.has(file), false)
  })

  test('keeps everything else, binary files included, untouched', () => {
    const { files } = stripTemplate(shop())

    assert.deepEqual([...files.keys()].sort(), [
      'apps/app/public/logo.png',
      'apps/app/src/api.ts',
      'db/sqlite/0001-init.sql',
      'package.json',
      'packages/functions/src/functions/get-item.function.ts',
      'pikku.config.json',
    ])
    assert.equal(files.get('apps/app/src/api.ts'), 'export const api = 1\n')
  })

  test('removes every @snippet marker line and only those lines', () => {
    const { files, edited } = stripTemplate(shop())

    assert.equal(
      files.get('packages/functions/src/functions/get-item.function.ts'),
      [
        "import { pikkuFunc } from '#pikku'",
        '',
        'export const getItem = pikkuFunc({',
        '  internal: true,',
        '  func: async () => 1,',
        '})',
        '',
      ].join('\n')
    )
    assert.equal(
      files.get('db/sqlite/0001-init.sql'),
      'CREATE TABLE items (id TEXT);\n'
    )
    assert.ok(edited.includes('db/sqlite/0001-init.sql'))
    assert.ok(!edited.includes('apps/app/src/api.ts'))
  })

  test('keeps only the listed package.json scripts', () => {
    const { files, removedScripts } = stripTemplate(shop())
    const { scripts } = JSON.parse(files.get('package.json')!)

    assert.deepEqual(Object.keys(scripts), ['prebuild', 'build', 'dev', 'test'])
    assert.deepEqual(removedScripts, ['cli:help', 'azure:plan'])
  })

  test('does not modify its input', () => {
    const input = shop()
    const before = new Map(input)
    stripTemplate(input)
    assert.deepEqual(input, before)
  })
})

describe('stripTemplate refuses to leave broken code', () => {
  test('fails when kept code imports a stripped file by relative path', () => {
    const files = shop()
    files.set(
      'apps/app/src/main.tsx',
      "import { x } from './examples/sdk.example'\n"
    )

    assert.throws(
      () => stripTemplate(files),
      (error: Error) =>
        error instanceof TemplateStripError &&
        error.message.includes(
          "apps/app/src/main.tsx imports './examples/sdk.example' (apps/app/src/examples/sdk.example.tsx)"
        )
    )
  })

  for (const [shape, source] of [
    ['a .js specifier', "import './client-examples.js'"],
    ['export … from', "export * from './client-examples.js'"],
    ['a dynamic import', "const m = await import('./client-examples.js')"],
    ['require', "const m = require('./client-examples')"],
    [
      'a multi-line import',
      "import {\n  a,\n  b,\n} from './lib/examples/core.example.js'",
    ],
  ] as const) {
    test(`catches ${shape}`, () => {
      const files = shop()
      files.set('packages/functions/src/index.ts', `${source}\n`)
      assert.throws(() => stripTemplate(files), TemplateStripError)
    })
  }

  test('catches a path-alias import of a stripped file', () => {
    const files = shop()
    files.set(
      'apps/app/src/routes/index.tsx',
      "import { x } from '@/examples/sdk.example'\n"
    )
    assert.throws(() => stripTemplate(files), /@\/examples\/sdk\.example/)
  })

  test('lets a stripped file import another stripped file', () => {
    const files = shop()
    files.set(
      'packages/functions/src/lib/examples/b.example.ts',
      "import '../../client-examples.js'\n"
    )
    assert.doesNotThrow(() => stripTemplate(files))
  })

  test('fails when a kept script runs a stripped script', () => {
    const files = shop()
    const manifest = JSON.parse(shopPackageJson)
    manifest.scripts.dev = 'bun run cli:help && bun scripts/dev.mjs'
    files.set('package.json', JSON.stringify(manifest))

    assert.throws(
      () => stripTemplate(files),
      /script "dev" runs "cli:help", which the strip removes/
    )
  })

  test('fails when a kept script uses a stripped file', () => {
    const files = shop()
    const manifest = JSON.parse(shopPackageJson)
    manifest.scripts.test = 'bun packages/functions/src/client-examples.ts'
    files.set('package.json', JSON.stringify(manifest))

    assert.throws(
      () => stripTemplate(files),
      /uses packages\/functions\/src\/client-examples\.ts/
    )
  })

  test('fails on a marker that shares its line with code', () => {
    assert.throws(
      () =>
        removeSnippetMarkers(
          'a.ts',
          'const a = 1\nconst b = 2 // @snippet end b\n'
        ),
      /a\.ts:2 has a @snippet marker after code/
    )
  })
})

describe('template.json', () => {
  test('replaces the default rules and is removed itself', () => {
    const files = shop()
    files.set(
      'template.json',
      JSON.stringify({
        strip: {
          files: ['pikku.example.config.json'],
          scripts: { keep: ['dev'] },
        },
      })
    )

    const result = stripTemplate(files)

    assert.deepEqual(result.removed, [
      'pikku.example.config.json',
      'template.json',
    ])
    assert.ok(result.files.has('packages/functions/src/client-examples.ts'))
    assert.match(
      result.files.get(
        'packages/functions/src/functions/get-item.function.ts'
      )!,
      /@snippet start getItem/
    )
    assert.deepEqual(
      Object.keys(JSON.parse(result.files.get('package.json')!).scripts),
      ['dev']
    )
  })

  test('without a strip key falls back to the default rules', () => {
    assert.equal(parseStripManifest('{"name":"shop"}'), undefined)
  })

  for (const [why, manifest, message] of [
    ['an unknown key', { strip: { remove: [] } }, /unknown key\(s\) remove/],
    ['files that are not globs', { strip: { files: 'x' } }, /files must be/],
    [
      'a scripts shape it does not know',
      { strip: { scripts: ['dev'] } },
      /scripts must be/,
    ],
  ] as const) {
    test(`refuses ${why}`, () => {
      assert.throws(
        () => parseStripManifest(JSON.stringify(manifest)),
        (error: Error) =>
          error instanceof TemplateStripError && message.test(error.message)
      )
    })
  }

  test('refuses invalid JSON', () => {
    assert.throws(() => parseStripManifest('{'), /not valid JSON/)
  })
})

describe('globToRegExp', () => {
  for (const [glob, file, matches] of [
    ['**/*.example.*', 'a/b/c.example.ts', true],
    ['**/*.example.*', 'c.example.tsx', true],
    ['**/*.example.*', 'a/example.ts', false],
    ['**/*.example.*', '.env.example', false],
    ['pikku.example.config.json', 'pikku.example.config.json', true],
    ['pikku.example.config.json', 'sub/pikku.example.config.json', false],
    ['src/*.ts', 'src/a/b.ts', false],
    ['src/**', 'src/a/b.ts', true],
  ] as const) {
    test(`${glob} ${matches ? 'matches' : 'does not match'} ${file}`, () => {
      assert.equal(globToRegExp(glob).test(file), matches)
    })
  }
})

describe('importSpecifiers', () => {
  test('finds static, side-effect, dynamic, re-export and require specifiers', () => {
    assert.deepEqual(
      importSpecifiers(
        [
          "import a from './a'",
          "import type { B } from './b.js'",
          "import './c.css'",
          "export { d } from './d'",
          "const e = await import('./e')",
          "const f = require('./f')",
        ].join('\n')
      ).sort(),
      ['./a', './b.js', './c.css', './d', './e', './f']
    )
  })
})

describe('stripTemplateDir', () => {
  let dir: string

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-template-'))
    for (const [file, text] of shop()) {
      fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true })
      fs.writeFileSync(path.join(dir, file), text ?? 'binary')
    }
  })

  after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  test('writes the strip to disk and removes directories left empty', () => {
    stripTemplateDir(dir, DEFAULT_STRIP_MANIFEST)

    assert.equal(fs.existsSync(path.join(dir, 'apps/app/src/examples')), false)
    assert.equal(
      fs.existsSync(path.join(dir, 'packages/functions/src/lib')),
      false
    )
    assert.equal(fs.existsSync(path.join(dir, 'apps/app/src/api.ts')), true)
    assert.equal(
      fs.readFileSync(path.join(dir, 'apps/app/public/logo.png'), 'utf8'),
      'binary'
    )
    assert.doesNotMatch(
      fs.readFileSync(path.join(dir, 'db/sqlite/0001-init.sql'), 'utf8'),
      /@snippet/
    )
  })
})
