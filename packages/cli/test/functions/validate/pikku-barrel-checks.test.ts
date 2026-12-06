import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runPikkuBarrelChecks } from '../../../src/functions/validate/pikku-barrel-checks.js'

const write = async (root: string, rel: string, content: string) => {
  const file = join(root, rel)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}

const project = async () => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-barrel-'))
  await write(root, 'pikku.config.json', '{}\n')
  return root
}

describe('pikku barrel checks', () => {
  test('flags a bare #pikku import', async () => {
    const root = await project()
    await write(
      root,
      'src/todo.function.ts',
      `import { pikkuFunc } from '#pikku'\n`
    )

    const findings = await runPikkuBarrelChecks(root)
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.severity, 'error')
    assert.match(findings[0]!.message, /#pikku/)
  })

  test('flags the hub reached as a deep file', async () => {
    const root = await project()
    await write(
      root,
      'src/todo.function.ts',
      `import { pikkuFunc } from '#pikku/pikku-types.gen.js'\n`
    )

    const findings = await runPikkuBarrelChecks(root)
    assert.equal(findings.length, 1)
  })

  test('accepts a leaf import', async () => {
    const root = await project()
    await write(
      root,
      'src/todo.function.ts',
      `import { pikkuFunc } from '#pikku/function'\nimport { wireHTTP } from '#pikku/http'\n`
    )

    assert.deepEqual(await runPikkuBarrelChecks(root), [])
  })

  test('accepts a deep generated file that is not the hub', async () => {
    const root = await project()
    await write(
      root,
      'src/client.ts',
      `import { pikkuFetch } from '#pikku/pikku-fetch.gen.js'\n`
    )

    assert.deepEqual(await runPikkuBarrelChecks(root), [])
  })

  test('ignores generated output and declaration files', async () => {
    const root = await project()
    await write(root, 'src/todo.gen.ts', `import { pikkuFunc } from '#pikku'\n`)
    await write(root, 'src/todo.d.ts', `import { pikkuFunc } from '#pikku'\n`)
    await write(root, '.pikku/thing.ts', `import { pikkuFunc } from '#pikku'\n`)
    await write(
      root,
      'node_modules/dep/index.ts',
      `import { pikkuFunc } from '#pikku'\n`
    )

    assert.deepEqual(await runPikkuBarrelChecks(root), [])
  })

  test('reports every offending file', async () => {
    const root = await project()
    await write(root, 'src/a.ts', `export * from '#pikku'\n`)
    await write(root, 'src/b.ts', `import type { X } from '#pikku'\n`)

    const findings = await runPikkuBarrelChecks(root)
    assert.equal(findings.length, 2)
  })

  describe('relative .pikku imports', () => {
    const flagged = async (source: string, file = 'src/a/b/c/db.ts') => {
      const root = await project()
      await write(root, file, source)
      return { root, findings: await runPikkuBarrelChecks(root) }
    }

    test('flags a static import and names the #pikku leaf', async () => {
      const { root, findings } = await flagged(
        `import { zod } from '../../../.pikku/db/zod.gen.js'\n`
      )
      assert.equal(findings.length, 1)
      const f = findings[0]!
      assert.equal(f.id, 'pikku-relative-import')
      assert.equal(f.severity, 'error')
      assert.equal(f.path, join(root, 'src/a/b/c/db.ts'))
      assert.match(f.message, /\.\.\/\.\.\/\.\.\/\.pikku\/db\/zod\.gen\.js/)
      assert.match(f.message, /#pikku\/db\/zod\.gen\.js/)
    })

    test('flags a type import', async () => {
      const { findings } = await flagged(
        `import type { DB } from '../../../.pikku/db/schema.gen.js'\n`
      )
      assert.equal(findings.length, 1)
      assert.match(findings[0]!.message, /#pikku\/db\/schema\.gen\.js/)
    })

    test('flags export-from', async () => {
      const { findings } = await flagged(
        `export * from './.pikku/x'\nexport { y } from '../.pikku/y.js'\n`
      )
      assert.equal(findings.length, 2)
    })

    test('flags a deeper path', async () => {
      const { findings } = await flagged(
        `import { z } from '../../../../.pikku/db/zod.gen.js'\n`
      )
      assert.equal(findings.length, 1)
    })

    test('accepts #pikku, ordinary relative files, and lookalike names', async () => {
      const { findings } = await flagged(
        [
          `import type { DB } from '#pikku/db/schema.gen.js'`,
          `import { a } from './helper.js'`,
          `import { b } from './pikku-helper.js'`,
          `import { c } from '../.pikku-runtime/thing.js'`,
          `import { d } from 'some-pkg/.pikku/x'`,
          '',
        ].join('\n')
      )
      assert.deepEqual(findings, [])
    })

    test('exempts the bootstrap side-effect import', async () => {
      const { findings } = await flagged(
        [
          `import '../.pikku/pikku-bootstrap.gen.js'`,
          `import '../../.pikku/pikku-bootstrap.gen.ts'`,
          `import '../.pikku/addon/pikku-bootstrap.gen.js'`,
          '',
        ].join('\n')
      )
      assert.deepEqual(findings, [])
    })

    test('still flags other leaves next to the bootstrap', async () => {
      const { findings } = await flagged(
        `import '../.pikku/pikku-bootstrap.gen.js'\nimport '../.pikku/pikku-bootstrap-scenarios.gen.js'\n`
      )
      assert.equal(findings.length, 1)
    })

    test('exempts data files, which #pikku cannot name', async () => {
      const { findings } = await flagged(
        `import meta from '../.pikku/scopes/pikku-scopes-meta.gen.json' with { type: 'json' }\n`
      )
      assert.deepEqual(findings, [])
    })

    test('flags extensionless and .mjs specifiers', async () => {
      const { findings } = await flagged(
        `import a from '../.pikku/x'\nimport b from '../.pikku/y.mjs'\n`
      )
      assert.equal(findings.length, 2)
    })

    const withImports = async (target: string) => {
      const root = await project()
      await write(
        root,
        'package.json',
        JSON.stringify({ imports: { '#pikku/*': target } })
      )
      await write(
        root,
        'src/a.ts',
        `import { z } from '../.pikku/addon/index.js'\n`
      )
      return runPikkuBarrelChecks(root)
    }

    test('exempts a project whose #pikku maps into dist', async () => {
      assert.deepEqual(await withImports('./dist/.pikku/*/index.js'), [])
    })

    test('flags the same file when #pikku maps to the source tree', async () => {
      assert.equal((await withImports('./.pikku/*/index.ts')).length, 1)
    })

    test('flags .gen, query-suffixed and bare .pikku specifiers', async () => {
      const { findings } = await flagged(
        [
          `import a from '../.pikku/db/zod.gen'`,
          `import b from '../.pikku/x.js?raw'`,
          `import c from '../.pikku'`,
          `import d from './.pikku'`,
          '',
        ].join('\n')
      )
      assert.equal(findings.length, 4)
    })

    test('exempts a json leaf even with a query', async () => {
      const { findings } = await flagged(
        `import m from '../.pikku/a/b.gen.json?raw'\n`
      )
      assert.deepEqual(findings, [])
    })

    test('does not suggest a #pikku leaf for another package', async () => {
      const { findings } = await flagged(
        `import type { M } from '../../../../stripe/.pikku/sdk/rpc/x.remote.gen.js'\n`
      )
      assert.equal(findings.length, 1)
      assert.match(findings[0]!.message, /another package/)
      assert.doesNotMatch(findings[0]!.message, /#pikku\/sdk/)
      assert.doesNotMatch(findings[0]!.fixHint ?? '', /#pikku\/sdk/)
    })

    test('suggests the leaf for the importer own tree and ancestors', async () => {
      const { findings } = await flagged(
        `import x from './../../.pikku/sdk/y.js'\n`
      )
      assert.match(findings[0]!.fixHint ?? '', /#pikku\/sdk\/y\.js/)
    })

    test('names the retired hub instead of suggesting it', async () => {
      const { findings } = await flagged(
        `import { pikkuFunc } from '../.pikku/pikku-types.gen.js'\n`
      )
      assert.equal(findings.length, 1)
      assert.match(findings[0]!.message, /retired re-export hub/)
      assert.doesNotMatch(findings[0]!.fixHint ?? '', /pikku-types/)
    })

    test('a trailing slash gets no empty leaf', async () => {
      const { findings } = await flagged(`import x from '../.pikku/'\n`)
      assert.equal(findings.length, 1)
      assert.doesNotMatch(findings[0]!.message, /'#pikku\/'/)
    })

    test('an extensionless leaf does not claim a specific file', async () => {
      const { findings } = await flagged(`import x from '../.pikku/x'\n`)
      assert.match(findings[0]!.message, /directory leaf resolves to its index/)
    })

    const withPackageJson = async (raw: string) => {
      const root = await project()
      await write(root, 'package.json', raw)
      await write(
        root,
        'src/a.ts',
        `import { z } from '../.pikku/addon/index.js'\n`
      )
      return runPikkuBarrelChecks(root)
    }

    test('malformed package.json does not throw and keeps the rule on', async () => {
      assert.equal((await withPackageJson('{ not json')).length, 1)
    })

    test('a conditional map with a source target keeps the rule on', async () => {
      const imports = {
        '#pikku/*': {
          types: './.pikku/*/index.ts',
          default: './dist/.pikku/*',
        },
      }
      assert.equal(
        (await withPackageJson(JSON.stringify({ imports }))).length,
        1
      )
    })

    test('a conditional map with only dist targets is exempt', async () => {
      const imports = {
        '#pikku/*.js': {
          types: './dist/.pikku/*.d.ts',
          default: './dist/.pikku/*.js',
        },
      }
      assert.deepEqual(await withPackageJson(JSON.stringify({ imports })), [])
    })

    test('ignores the generated tree itself', async () => {
      const { findings } = await flagged(
        `import { z } from '../.pikku/db/zod.gen.js'\n`,
        '.pikku/db/thing.ts'
      )
      assert.deepEqual(findings, [])
    })
  })
})
