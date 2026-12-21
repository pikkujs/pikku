import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { findSourceFiles } from '../../src/utils/find-source-files.js'
import { findConfigFileOrNull } from '../../src/utils/pikku-cli-config.js'

// Bun lists a folder in the order of the disk, which differs per folder, so one
// folder can come out sorted by luck. These use enough of them to rule that out.
const FOLDERS = 16

const cwd = process.cwd()
let root: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'pikku-order-')))
})
afterEach(async () => {
  process.chdir(cwd)
  await rm(root, { recursive: true, force: true })
})

test('pikku.config.json is chosen over a pikku.config.ts beside it', async () => {
  const chosen = new Set<string>()
  for (let i = 0; i < FOLDERS; i++) {
    const dir = join(root, `project-${i}`)
    await mkdir(join(dir, '.git'), { recursive: true })
    await writeFile(join(dir, 'pikku.config.ts'), '')
    await writeFile(join(dir, 'pikku.config.json'), '{}')
    process.chdir(dir)
    chosen.add(basename((await findConfigFileOrNull())!))
  }
  assert.deepEqual([...chosen], ['pikku.config.json'])
})

test('source files are listed in name order', async () => {
  const names = Array.from({ length: FOLDERS }, (_, i) => `f${i}.ts`)
  for (const name of names) await writeFile(join(root, name), '')
  const found = await findSourceFiles(root, ['.'], [])
  assert.deepEqual(
    found.map((file) => basename(file)),
    [...names].sort()
  )
})
