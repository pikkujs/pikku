import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CLILogger } from '../../../../src/services/cli-logger.service.js'
import { setScaffoldWriteGuard } from '../../../../src/utils/file-writer.js'
import { runProjectCompilers } from '../../../../src/functions/wirings/compilers/runner.js'

async function project(t: TestContext) {
  const rootDir = await mkdtemp(join(import.meta.dirname, '.project-'))
  t.after(() => rm(rootDir, { recursive: true, force: true }))
  const config = {
    rootDir,
    resolvedScaffoldDir: join(rootDir, 'src/scaffold'),
    outDir: join(rootDir, '.pikku'),
    sourceDirs: ['src', 'src'],
    ignoreFiles: ['**/ignored.compiler.ts'],
    packageMappings: {},
  }
  const logger = new CLILogger({ logLogo: false, silent: true })
  const dir = join(config.resolvedScaffoldDir, 'compilers')
  const src = join(rootDir, 'src')
  await mkdir(src)
  const declare = (file: string, func: string, name = 'example') =>
    writeFile(
      join(src, file + '.compiler.ts'),
      `
import { pikkuCompiler } from '@pikku/core/compiler'
export const ${name} = pikkuCompiler({
  title: "Test", phase: "beforeInspection",
  func: async ({ files }, { source }, { emit, importPath }) => { ${func} },
})`
    )
  return {
    src,
    dir,
    declare,
    config,
    file: join(dir, 'example.functions.gen.ts'),
    run: () => runProjectCompilers(config, logger, 'beforeInspection'),
  }
}

test('discovery, relative imports, stable writes and stale removal', async (t) => {
  const { src, dir, declare, file, run } = await project(t)
  await declare('ignored', 'throw Error("ignored")')
  await declare(
    'app',
    `
    if (source !== 'src/app.compiler.ts' || !files.exists(source)) throw Error(source)
    emit('functions.gen.ts', "export * from '" + importPath('src/model.ts') + "'")
  `
  )
  await run()
  assert.match(
    await readFile(file, 'utf8'),
    /export \* from '\.\.\/\.\.\/model\.js'/
  )
  const before = await stat(file)
  await run()
  assert.equal((await stat(file)).mtimeMs, before.mtimeMs)
  const manual = join(dir, 'mine.gen.ts')
  await writeFile(manual, 'handwritten')
  await rm(join(src, 'app.compiler.ts'))
  await run()
  await assert.rejects(stat(file), { code: 'ENOENT' })
  assert.equal(await readFile(manual, 'utf8'), 'handwritten')
})

test('failed generation and duplicate declarations leave earlier files intact', async (t) => {
  const { declare, file, run } = await project(t)
  await declare('app', "emit('functions.gen.ts', 'original')")
  await run()
  const original = await readFile(file, 'utf8')
  await declare(
    'other',
    "emit('second.gen.ts', 'partial'); throw Error('failed')",
    'other'
  )
  await assert.rejects(run(), /other.compiler.ts#other.*failed/)
  assert.equal(await readFile(file, 'utf8'), original)
  await declare('third', '')
  await assert.rejects(run(), /Duplicate compiler/)
})

test('rejects duplicate or unsafe destinations before writing', async (t) => {
  for (const [body, problem] of [
    ["emit('../outside.gen.ts', '')", /filename/],
    ["emit('a.gen.ts', ''); emit('A.gen.ts', '')", /Duplicate output/],
  ] as const) {
    const { declare, run, dir } = await project(t)
    await declare('bad', body)
    await assert.rejects(run(), problem)
    await assert.rejects(stat(dir), { code: 'ENOENT' })
  }
})

test('protects edited, unowned and symlinked files', async (t) => {
  const { declare, run, file, src } = await project(t)
  await declare('app', "emit('functions.gen.ts', 'original')")
  await run()
  await writeFile(file, (await readFile(file, 'utf8')) + ' edited')
  await assert.rejects(run(), /local changes/)
  await writeFile(file, 'manual')
  await assert.rejects(run(), /Refusing to overwrite/)
  await rm(file)
  await symlink(join(src, 'app.compiler.ts'), file)
  await assert.rejects(run(), /Refusing to overwrite/)
})

test('per-unit deploy does not execute source compilers', async (t) => {
  const { declare, run, config } = await project(t)
  await declare('app', "throw Error('ran during deploy')")
  setScaffoldWriteGuard(config.resolvedScaffoldDir)
  t.after(() => setScaffoldWriteGuard(undefined))
  await run()
})
