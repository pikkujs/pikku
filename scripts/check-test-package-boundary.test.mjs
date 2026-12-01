import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { checkBoundary, stripComments } from './check-test-package-boundary.mjs'

const roots = []
const fixture = (files) => {
  const root = mkdtempSync(join(tmpdir(), 'boundary-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(
      full,
      typeof content === 'string' ? content : JSON.stringify(content)
    )
  }
  return root
}
process.on('exit', () =>
  roots.forEach((r) => rmSync(r, { recursive: true, force: true }))
)

const core = { name: '@pikku/core', version: '1.0.0' }
const lib = (extra = {}) => ({
  name: '@pikku/some-lib',
  version: '1.0.0',
  ...extra,
})
const problems = (files) => checkBoundary(fixture(files))

describe('a clean tree', () => {
  test('passes: a dev dependency, a test importing the kit, comments naming it', () => {
    assert.deepEqual(
      problems({
        'packages/core/package.json': core,
        'packages/core/src/index.ts': `// see @pikku/test/telemetry-store\nexport const a = 1\n`,
        'packages/lib/package.json': lib({
          devDependencies: { '@pikku/test': '^0.12.0' },
        }),
        'packages/lib/src/index.ts': `export const b = 1\n`,
        'packages/lib/test/a.test.ts': `import { defineServiceTests } from '@pikku/test'\n`,
        'packages/lib/src/thing.test.ts': `import '@pikku/test'\n`,
      }),
      []
    )
  })

  test('a development tool may depend on and import the kit', () => {
    assert.deepEqual(
      problems({
        'packages/cli/package.json': {
          name: '@pikku/cli',
          dependencies: { '@pikku/test': '^0.12.0' },
        },
        'packages/cli/src/a.ts': `import '@pikku/test/scenario'\n`,
      }),
      []
    )
  })
})

describe('rule (a): core never names the kit', () => {
  test('in package.json, devDependencies included', () => {
    const found = problems({
      'packages/core/package.json': {
        ...core,
        devDependencies: { '@pikku/test': '^0.12.0' },
      },
    })
    assert.match(found.join('\n'), /\(a\) packages\/core\/package.json/)
  })

  test('through an npm alias or an imports entry in package.json', () => {
    for (const manifest of [
      { ...core, devDependencies: { kit: 'npm:@pikku/test@^0.12.0' } },
      { ...core, imports: { '#kit': '@pikku/test' } },
    ]) {
      assert.match(
        problems({ 'packages/core/package.json': manifest }).join('\n'),
        /\(a\)/
      )
    }
  })

  test('from a core test, which would load the kit through the root hoist', () => {
    assert.match(
      problems({
        'packages/core/package.json': core,
        'packages/core/test/a.test.ts': `import { RecordingTracer } from '@pikku/test'\n`,
      }).join('\n'),
      /\(a\) packages\/core\/test\/a\.test\.ts/
    )
  })
})

describe('rule (b): nothing that ships depends on the kit', () => {
  test('in dependencies, peerDependencies or optionalDependencies', () => {
    for (const field of [
      'dependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      assert.match(
        problems({
          'packages/lib/package.json': lib({
            [field]: { '@pikku/test': '^0.12.0' },
          }),
        }).join('\n'),
        new RegExp(`\\(b\\).*${field}`)
      )
    }
  })

  test('through an npm alias', () => {
    assert.match(
      problems({
        'packages/lib/package.json': lib({
          dependencies: { 'pikku-kit': 'npm:@pikku/test@^0.12.0' },
        }),
      }).join('\n'),
      /\(b\).*pikku-kit/
    )
  })

  test('through an imports entry', () => {
    assert.match(
      problems({
        'packages/lib/package.json': lib({
          imports: { '#kit': '@pikku/test' },
        }),
      }).join('\n'),
      /\(b\).*#kit/
    )
  })

  test('in a template or recipe, which is copied into a user app', () => {
    for (const top of ['templates', 'recipes']) {
      assert.match(
        problems({
          [`${top}/app/package.json`]: {
            name: 'app',
            private: true,
            dependencies: { '@pikku/test': '^0.12.0' },
          },
        }).join('\n'),
        /\(b\)/
      )
    }
  })

  test('a template may take the kit as a dev dependency', () => {
    assert.deepEqual(
      problems({
        'templates/app/package.json': {
          name: 'app',
          private: true,
          devDependencies: { '@pikku/test': '^0.12.0' },
        },
        'templates/app/src/a.ts': `export const a = 1\n`,
      }),
      []
    )
  })
})

describe('rule (c): shipped source never names the kit', () => {
  const importing = (path, code, manifest = lib()) =>
    problems({
      'packages/lib/package.json': manifest,
      [`packages/lib/${path}`]: code,
    })

  test('static, dynamic, require, and export-from imports', () => {
    for (const code of [
      `import { a } from '@pikku/test'\n`,
      `import('@pikku/test/scenario')\n`,
      `const a = require("@pikku/test")\n`,
      `export * from '@pikku/test'\n`,
    ]) {
      assert.match(importing('src/a.ts', code).join('\n'), /\(c\)/, code)
    }
  })

  test('a template literal or a variable holding the name', () => {
    for (const code of [
      'await import(`@pikku/test`)\n',
      `const name = '@pikku/test'\nawait import(name)\n`,
    ]) {
      assert.match(importing('src/a.ts', code).join('\n'), /\(c\)/, code)
    }
  })

  test('an npm alias dependency imported by its alias name', () => {
    assert.match(
      importing(
        'src/a.ts',
        `import { x } from 'pikku-kit/scenario'\n`,
        lib({
          devDependencies: { 'pikku-kit': 'npm:@pikku/test@^0.12.0' },
        })
      ).join('\n'),
      /\(c\)/
    )
  })

  test('an imports alias', () => {
    assert.match(
      importing(
        'src/a.ts',
        `import { x } from '#kit'\n`,
        lib({
          imports: { '#kit': '@pikku/test' },
        })
      ).join('\n'),
      /\(c\)/
    )
  })

  test('production code under src/test/ is not a test file', () => {
    assert.match(
      importing('src/test/helper.ts', `import '@pikku/test'\n`).join('\n'),
      /\(c\)/
    )
  })

  test('code outside src/', () => {
    for (const path of ['bin/cli.js', 'scripts/run.mjs', 'index.ts']) {
      assert.match(
        importing(path, `import '@pikku/test'\n`).join('\n'),
        /\(c\)/,
        path
      )
    }
  })

  test('a template names it from non-test source', () => {
    assert.match(
      problems({
        'templates/app/package.json': { name: 'app', private: true },
        'templates/app/src/a.ts': `import '@pikku/test'\n`,
      }).join('\n'),
      /\(c\)/
    )
  })

  test('the package top-level test/ and *.test.* files are exempt', () => {
    for (const path of ['test/a.ts', 'tests/a.ts', 'src/a.spec.ts']) {
      assert.deepEqual(importing(path, `import '@pikku/test'\n`), [], path)
    }
  })

  test('only an exact specifier counts, so prose and similar names do not', () => {
    assert.deepEqual(
      importing(
        'src/a.ts',
        `throw new Error('Install @pikku/test first')\nimport '@pikku/testing'\n`
      ),
      []
    )
  })
})

describe('rule (d): core names no test runner', () => {
  test('node: and bare built-ins', () => {
    for (const specifier of [
      'node:test',
      'node:assert',
      'node:assert/strict',
      'assert',
      'assert/strict',
      'test',
    ]) {
      assert.match(
        problems({
          'packages/core/package.json': core,
          'packages/core/src/a.ts': `import x from '${specifier}'\n`,
        }).join('\n'),
        /\(d\)/,
        specifier
      )
    }
  })

  test('core tests may use the runner', () => {
    assert.deepEqual(
      problems({
        'packages/core/package.json': core,
        'packages/core/test/a.test.ts': `import { test } from 'node:test'\n`,
      }),
      []
    )
  })
})

describe("rule (e): the kit's private door stays closed", () => {
  const kit = `import { clearRuntimeCaches } from '@pikku/core/internal/test-kit'\n`

  test('@pikku/test and core are held to it too', () => {
    for (const [pkg, name] of [
      ['core', '@pikku/core'],
      ['test', '@pikku/test'],
    ]) {
      const found = problems({
        'packages/core/package.json': core,
        [`packages/${pkg}/package.json`]: { name, version: '1.0.0' },
        [`packages/${pkg}/src/a.ts`]: kit,
      })
      assert.match(found.join('\n'), /\(e\)/, name)
    }
  })

  for (const [where, file] of [
    ['source', 'src/a.ts'],
    ['a test file', 'test/a.test.ts'],
    ['a script outside src', 'bin/run.js'],
  ]) {
    test(`a package naming it in ${where} is refused`, () => {
      const found = problems({
        'packages/core/package.json': core,
        'packages/lib/package.json': lib(),
        [`packages/lib/${file}`]: kit,
      })
      assert.match(found.join('\n'), /\(e\)/)
    })
  }

  test('a private package and a dev tool are held to it too', () => {
    const found = problems({
      'packages/core/package.json': core,
      'packages/cli/package.json': { name: '@pikku/cli', version: '1.0.0' },
      'packages/cli/src/a.ts': `await import(\`@pikku/core/internal/test-kit\`)\n`,
    })
    assert.match(found.join('\n'), /\(e\).*cli/)
  })

  test('the other internal subpaths stay open', () => {
    assert.deepEqual(
      problems({
        'packages/core/package.json': core,
        'packages/cli/package.json': { name: '@pikku/cli', version: '1.0.0' },
        'packages/cli/src/a.ts': `import '@pikku/core/internal/event-hub'\n`,
      }),
      []
    )
  })
})

describe('stripComments', () => {
  test('drops comments but keeps strings that contain comment markers', () => {
    assert.equal(
      stripComments(`const a = 'http://x' // c\n/* b */ const b = "a//b"`),
      `const a = 'http://x' \n const b = "a//b"`
    )
  })
})
