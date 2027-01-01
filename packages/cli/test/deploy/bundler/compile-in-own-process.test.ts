import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { BunBundler } from '../../../src/deploy/bundler/bun-bundler.js'
import type { CompileInput } from '../../../src/deploy/bundler/bundler.interface.js'

const project = async (imports: string) => {
  const projectDir = await realpath(
    await mkdtemp(join(tmpdir(), 'pikku-own-process-'))
  )
  const packageDir = join(projectDir, 'node_modules', 'greeting')
  await mkdir(packageDir, { recursive: true })
  await writeFile(
    join(packageDir, 'package.json'),
    JSON.stringify({ name: 'greeting', main: 'index.js' })
  )
  await writeFile(
    join(packageDir, 'index.js'),
    `import { readFileSync } from 'node:fs'\nexport const greeting = 'hello from the package' + typeof readFileSync\n`
  )
  const entryPath = join(projectDir, '.gen', 'sealed', 'entry.ts')
  const input: CompileInput = {
    unitName: 'sealed',
    entryPath,
    bundlePath: join(projectDir, 'program.js'),
    projectDir,
    platform: 'node',
    format: 'esm',
    externals: ['left-out'],
    sourcemap: false,
    emitMetafile: true,
    deadPatterns: [/^dead-package$/],
    mangleIdentifiers: false,
    splitting: false,
    ownProcess: true,
  }
  const generate = async () => {
    await mkdir(join(projectDir, '.gen', 'sealed'), { recursive: true })
    await writeFile(entryPath, imports)
  }
  return { input, generate }
}

test('code generated in a folder Bun already missed still finds its packages', async () => {
  const { input, generate } = await project(
    `import { greeting } from 'greeting'\nconsole.log(greeting)\n`
  )
  // Looks for the folder before it is there, as inspecting a new project does.
  Bun.resolveSync('greeting', join(input.entryPath, '..'))
  await generate()

  const { metafileJson } = await new BunBundler().compile(input)

  assert.match(
    await readFile(input.bundlePath, 'utf-8'),
    /hello from the package/
  )
  assert.match(metafileJson ?? '', /greeting\/index\.js/)
})

test('patterns arrive, and so do the packages that were left out', async () => {
  const { input, generate } = await project(
    `import dead from 'dead-package'\nimport out from 'left-out'\nconsole.log(dead, out)\n`
  )
  await generate()

  const { externalPackages } = await new BunBundler().compile(input)

  assert.deepEqual([...externalPackages], ['left-out'])
})

test('what could not be bundled is said, with the name of what is missing', async () => {
  const { input, generate } = await project(
    `import nothing from 'not-installed'\nconsole.log(nothing)\n`
  )
  await generate()

  await assert.rejects(new BunBundler().compile(input), /not-installed/)
})
