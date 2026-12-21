import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BunBundler } from '../../../src/deploy/bundler/bun-bundler.js'
import { NodeBundler } from '../../../src/deploy/bundler/node-bundler.js'
import type { BundleUnitsOptions } from '../../../src/deploy/bundler/bundler.interface.js'

const unit = { name: 'app' }
const manifest = { units: [unit] } as never

/** The entry and a lazy module share one AsyncLocalStorage, as the broker does. */
const files: Record<string, string> = {
  'entry.ts': `
    import { dirname } from 'node:path'
    import { fileURLToPath } from 'node:url'
    import { store } from './store.js'
    const load = { used: () => import('./used.js'), unused: () => import('./unused.js') }
    const used = await load[process.env.PICK ?? 'used']()
    const here = dirname(fileURLToPath(import.meta.url))
    console.log(JSON.stringify({
      shared: store.run('token', () => used.read()),
      sameDir: used.dir === here,
      ran: globalThis.ran,
    }))
  `,
  'store.ts': `
    import { AsyncLocalStorage } from 'node:async_hooks'
    export const store = new AsyncLocalStorage<string>()
  `,
  'used.ts': `
    import cjs from './legacy.cjs'
    import { store } from './store.js'
    ;(globalThis as any).ran = [...((globalThis as any).ran ?? []), 'used']
    export const read = () => store.getStore()
    export const dir = cjs.dirOf(import.meta.url)
  `,
  'legacy.cjs': `
    const path = require('path')
    const url = require('url')
    module.exports = { dirOf: (file) => path.dirname(url.fileURLToPath(file)) }
  `,
  'unused.ts': `
    import only from 'only-in-a-chunk'
    ;(globalThis as any).ran = [...((globalThis as any).ran ?? []), 'unused-marker']
    export const read = () => only
    export const dir = ''
  `,
}

const bundlers = {
  bun: () => new BunBundler(),
  esbuild: () => new NodeBundler(),
}

for (const [name, create] of Object.entries(bundlers)) {
  describe(`splitting with ${name}`, () => {
    let project: string
    let out: string

    const bundle = async (options: BundleUnitsOptions = {}) => {
      const { results, errors } = await create().bundleUnits(
        project,
        manifest,
        new Map([[unit.name, join(project, 'entry.ts')]]),
        join(project, 'build'),
        {
          externals: ['node:*', 'only-in-a-chunk'],
          splitting: true,
          ...options,
        }
      )
      assert.deepEqual(errors, [])
      const chunks = (await readdir(out)).filter((f) =>
        f.startsWith('bundle.chunk-')
      )
      return { result: results[0]!, chunks }
    }

    before(async () => {
      project = await mkdtemp(join(tmpdir(), `pikku-split-${name}-`))
      out = join(project, 'build', unit.name)
      for (const [file, source] of Object.entries(files)) {
        await writeFile(join(project, file), source, 'utf-8')
      }
      await writeFile(
        join(project, 'package.json'),
        JSON.stringify({ dependencies: { 'only-in-a-chunk': '1.2.3' } })
      )
    })

    after(() => rm(project, { recursive: true, force: true }))

    test('a lazy module leaves the entry and still runs from anywhere', async () => {
      const { result, chunks } = await bundle()

      const entry = await readFile(result.bundlePath, 'utf-8')
      assert.ok(chunks.length >= 2)
      assert.doesNotMatch(entry, /unused-marker/)

      const elsewhere = join(project, 'elsewhere')
      await mkdir(elsewhere, { recursive: true })
      for (const runtime of [process.execPath, 'node']) {
        const output = execFileSync(runtime, [result.bundlePath], {
          cwd: elsewhere,
          encoding: 'utf-8',
        })
        assert.deepEqual(JSON.parse(output), {
          shared: 'token',
          sameDir: true,
          ran: ['used'],
        })
      }
    })

    test('a package only a chunk imports is still a dependency', async () => {
      const { result } = await bundle()

      assert.deepEqual(Object.keys(result.exactDependencies), [
        'only-in-a-chunk',
      ])
    })

    test('a change inside a chunk changes the bundle hash and drops the old chunk', async () => {
      const first = await bundle()
      await writeFile(
        join(project, 'unused.ts'),
        files['unused.ts']!.replace('unused-marker', 'changed-marker')
      )
      const second = await bundle()

      assert.notEqual(second.result.bundleHash, first.result.bundleHash)
      assert.equal(second.chunks.length, first.chunks.length)
      const contents = await Promise.all(
        second.chunks.map((f) => readFile(join(out, f), 'utf-8'))
      )
      assert.ok(contents.some((c) => c.includes('changed-marker')))
      assert.ok(!contents.some((c) => c.includes('unused-marker')))
    })

    test('sourcemaps keep one map per file', async () => {
      const { chunks } = await bundle({ sourcemap: true })

      const scripts = chunks.filter((f) => f.endsWith('.js'))
      for (const script of ['bundle.js', ...scripts]) {
        const map = JSON.parse(
          await readFile(join(out, `${script}.map`), 'utf-8')
        )
        assert.equal(map.version, 3)
      }
    })

    test('one file when it is off, or the platform is not node', async () => {
      await bundle()
      for (const options of [
        { splitting: false },
        { platform: 'neutral', noRequireShim: true } as const,
      ]) {
        if (options.platform) {
          await writeFile(
            join(project, 'entry.ts'),
            `console.log((await import('./store.js')).store)`
          )
        }
        const { chunks } = await bundle(options)
        assert.deepEqual(chunks, [])
      }
      await writeFile(join(project, 'entry.ts'), files['entry.ts']!)
    })
  })
}
