import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('pikku all reports the schema import failure instead of PKU724', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const file = join(root, 'src/functions/broken-schema.ts')
  await writeFile(
    file,
    `import { pikkuSessionlessFunc } from '#pikku/function'
import { z } from 'zod'
throw new Error('schema dependency unavailable')
export const BrokenInput = z.object({ name: z.string() })
export const broken = pikkuSessionlessFunc({
  input: BrokenInput,
  func: async (_, data) => data.name,
})
`,
    { flag: 'wx' }
  )
  try {
    const run = spawnSync(
      'node',
      [join(root, '../../packages/cli/dist/bin/pikku.js'), 'all'],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, PIKKU_INSPECTOR_ZOD: 'node' },
      }
    )
    const output = run.stdout + run.stderr
    assert.equal(run.status, 1, output)
    assert.match(output, /schema dependency unavailable/)
    assert.doesNotMatch(output, /PKU724/)
  } finally {
    await rm(file)
  }
})
