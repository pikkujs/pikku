import { strict as assert } from 'node:assert'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { Worker } from 'node:worker_threads'
import {
  assembleBackendSdk,
  exposedClientFiles,
} from '../../src/utils/backend-sdk.js'

describe('assembleBackendSdk', () => {
  const dirs: string[] = []
  after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

  const put = (file: string, content: string) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }

  const project = (summary: { exposed: string[]; remote: string[] }) => {
    const root = mkdtempSync(join(tmpdir(), 'backend-sdk-'))
    dirs.push(root)
    const outDir = join(root, '.pikku', 'backends', 'api')
    const files = exposedClientFiles(outDir)
    put(
      files.fetchFile!,
      "import type { Map } from '../../rpc/map.gen.js'\nimport { x } from '../../../../../src/x.js'\nexport {}\n"
    )
    put(
      join(outDir, 'rpc', 'map.gen.ts'),
      "import type { T } from '../types.d.js'\n"
    )
    put(join(outDir, 'types.d.ts'), 'export type T = 1\n')
    put(join(outDir, 'sdk', 'summary.json'), JSON.stringify(summary))
    put(
      join(root, 'package.json'),
      '{"name":"app","version":"1.2.3","peerDependencies":{"@pikku/core":"^1.0.0"}}'
    )
    return { root, outDir }
  }

  test('moves the exposed clients and the maps they import under contract/', () => {
    const { root, outDir } = project({ exposed: ['a'], remote: [] })
    const result = assembleBackendSdk({
      projectDir: root,
      rootDir: root,
      backend: 'api',
      backendOutDir: outDir,
      publish: false,
    })
    const fetch = readFileSync(
      join(result.dir, 'exposed', 'pikku-fetch.gen.ts'),
      'utf-8'
    )
    assert.match(fetch, /'\.\/contract\/rpc\/map\.gen\.js'/)
    assert.match(fetch, /'\.\.\/\.\.\/\.\.\/\.\.\/src\/x\.js'/)
    assert.ok(existsSync(join(result.dir, 'exposed', 'contract', 'types.d.ts')))
    assert.ok(existsSync(join(result.dir, 'manifest.json')))
    assert.ok(!existsSync(join(result.dir, 'remote')))
  })

  test('re-points the glob of the mocks module, which is not an import, at the same .mocks folder', () => {
    const { root, outDir } = project({ exposed: ['a'], remote: [] })
    const mocksFile = join(outDir, 'sdk', 'exposed', 'mocks.gen.ts')
    put(
      mocksFile,
      "import { registerMocks } from './pikku-react-query.gen.js'\n" +
        "registerMocks([{ files: import.meta.glob('../../../../../.mocks/*/*.json', { eager: true, import: 'default' }) }])\n"
    )
    const result = assembleBackendSdk({
      projectDir: root,
      rootDir: root,
      backend: 'api',
      backendOutDir: outDir,
      publish: false,
    })
    const mocks = readFileSync(
      join(result.dir, 'exposed', 'mocks.gen.ts'),
      'utf-8'
    )
    // .pikku/backends/api/sdk/exposed -> .pikku/sdk/api/exposed: one level up
    assert.match(
      mocks,
      /import\.meta\.glob\('\.\.\/\.\.\/\.\.\/\.\.\/\.mocks\/\*\/\*\.json'/
    )
  })

  test('a second pass changes only what changed, and removes what is gone', () => {
    const { root, outDir } = project({ exposed: ['a'], remote: ['pay'] })
    const old = join(outDir, 'sdk', 'exposed', 'old', 'gone.gen.ts')
    put(old, 'export {}\n')
    put(join(outDir, 'sdk', 'remote', 'manifest.json'), '{}')
    const assemble = () =>
      assembleBackendSdk({
        projectDir: root,
        rootDir: root,
        backend: 'api',
        backendOutDir: outDir,
        publish: false,
      })
    const { dir } = assemble()
    const types = join(dir, 'exposed', 'contract', 'types.d.ts')
    const untouched = statSync(join(dir, 'exposed', 'pikku-fetch.gen.ts')).ino
    assert.ok(existsSync(join(dir, 'exposed', 'old', 'gone.gen.ts')))

    rmSync(old)
    rmSync(join(outDir, 'sdk', 'remote'), { recursive: true })
    put(join(outDir, 'types.d.ts'), 'export type T = 2\n')
    assemble()
    assert.equal(readFileSync(types, 'utf-8'), 'export type T = 2\n')
    assert.equal(
      statSync(join(dir, 'exposed', 'pikku-fetch.gen.ts')).ino,
      untouched
    )
    assert.ok(!existsSync(join(dir, 'exposed', 'old')))
    assert.ok(!existsSync(join(dir, 'remote')))
  })

  test('a client can be read at any moment of a new pass', async () => {
    const { root, outDir } = project({ exposed: ['a'], remote: [] })
    const assemble = () =>
      assembleBackendSdk({
        projectDir: root,
        rootDir: root,
        backend: 'api',
        backendOutDir: outDir,
        publish: false,
      })
    const { dir } = assemble()
    // Another thread, since a pass does not let go of its own.
    const shared = new Int32Array(new SharedArrayBuffer(12))
    const reader = new Worker(
      `const { readFileSync } = require('node:fs')
       const { workerData: { shared, file } } = require('node:worker_threads')
       while (!Atomics.load(shared, 0)) {
         let whole = false
         try { whole = readFileSync(file, 'utf-8').endsWith('// end\\n') } catch {}
         Atomics.add(shared, whole ? 1 : 2, 1)
       }`,
      {
        eval: true,
        workerData: {
          shared,
          file: join(dir, 'exposed', 'contract', 'types.d.ts'),
        },
      }
    )
    const done = new Promise((resolve, reject) => {
      reader.once('exit', resolve)
      reader.once('error', reject)
    })
    const generate = (pass: number) => {
      put(
        join(outDir, 'types.d.ts'),
        `export type T = ${pass}\n${'// filler\n'.repeat(2000)}// end\n`
      )
      assemble()
    }
    generate(0)
    while (!Atomics.load(shared, 1)) await new Promise((r) => setTimeout(r, 5))
    Atomics.store(shared, 2, 0)
    for (let pass = 1; pass <= 200; pass++) generate(pass)
    Atomics.store(shared, 0, 1)
    await done
    assert.equal(Atomics.load(shared, 2), 0)
  })

  test('publish is refused when the backend has no remote functions', () => {
    const { root, outDir } = project({ exposed: ['a'], remote: [] })
    assert.throws(
      () =>
        assembleBackendSdk({
          projectDir: root,
          rootDir: root,
          backend: 'api',
          backendOutDir: outDir,
          publish: true,
        }),
      /no remote functions/
    )
  })

  test('publish packs the remote SDK beside package.json', () => {
    const { root, outDir } = project({ exposed: [], remote: ['pay'] })
    put(join(outDir, 'sdk', 'remote', 'manifest.json'), '{"name":"app-api"}')
    const result = assembleBackendSdk({
      projectDir: root,
      rootDir: root,
      backend: 'api',
      backendOutDir: outDir,
      publish: true,
    })
    assert.ok(result.tarball && existsSync(result.tarball))
    assert.ok(existsSync(join(result.dir, 'remote', 'manifest.json')))
  })
})
