import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import * as PIKKU_CHECKS from '../../../src/functions/validate/checks/index.js'
import { readChecks } from '../../../src/functions/wirings/checks/read-checks.js'

test("every one of Pikku's own checks is exported, so it runs", async () => {
  const dir = join(
    import.meta.dirname,
    '../../../src/functions/validate/checks'
  )
  const declared: string[] = []
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.check.ts')) continue
    const read = readChecks(file, await readFile(join(dir, file), 'utf8'))
    assert.deepEqual(read.problems, [])
    declared.push(...Object.keys(read.found))
  }
  assert.deepEqual(Object.keys(PIKKU_CHECKS).sort(), declared.sort())
})
