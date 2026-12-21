import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import {
  getTsWriteGeneration,
  setScaffoldWriteGuard,
} from '../../../../src/utils/file-writer.js'
import { pikkuAIScaffold } from '../../../../src/functions/wirings/ai/pikku-command-ai.js'

test('switches bindings before inspection, removes only pristine scaffold files and protects deploy codegen', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-ai-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'src', 'scaffold')
  const defaultPath = join(dir, 'ai', 'ai.gen.ts')
  const custom = join(root, 'src', 'custom.ts')
  const run = (ai: boolean | object, file = defaultPath, deploy = false) => {
    const config = {
      rootDir: root,
      outDir: join(root, '.pikku'),
      scaffold: { ai },
      aiFile: ai ? file : undefined,
      packageMappings: {},
      resolvedScaffoldDir: dir,
    }
    return (pikkuAIScaffold as unknown as { func: Function }).func(
      {
        config,
        variables: { get: () => (deploy ? 1 : undefined) },
        logger: { info() {}, debug() {}, warn() {}, error() {} },
      },
      undefined,
      {}
    )
  }
  await run(false)
  assert.equal(existsSync(defaultPath), false)
  await run(true)
  const original = await readFile(defaultPath, 'utf8')
  await run(true)
  assert.equal(await readFile(defaultPath, 'utf8'), original)
  await run({ remote: true }, defaultPath, true)
  assert.equal(await readFile(defaultPath, 'utf8'), original)
  await run({ remote: true }, custom)
  assert.equal(existsSync(defaultPath), false)
  assert.match(await readFile(custom, 'utf8'), /wireRemoteAddon/)
  // The generated output cache is disposable even when the path is custom.
  await rm(join(root, '.pikku'), { recursive: true, force: true })
  const previousGeneration = getTsWriteGeneration()
  try {
    setScaffoldWriteGuard(dir, join(root, '.pikku'))
    await run(false)
    assert.equal(existsSync(custom), true)
  } finally {
    setScaffoldWriteGuard(undefined)
  }
  await run(false)
  assert.ok(getTsWriteGeneration() > previousGeneration)
  assert.equal(existsSync(custom), false)
  await run(true)
  const handEdited = original + '// keep me\n'
  await writeFile(defaultPath, handEdited)
  await assert.rejects(run(false), /edited/)
  assert.equal(await readFile(defaultPath, 'utf8'), handEdited)
  await writeFile(defaultPath, '// User source\n')
  await assert.rejects(run(true), /existing/)
  assert.equal(await readFile(defaultPath, 'utf8'), '// User source\n')
})
