import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRecordingLogger } from '../../src/native/diagnostics.js'
import { inspect } from '../../src/native/inspect.js'
import { availableEngines, withEngine } from './test-engines.js'

const root = resolve(
  fileURLToPath(new URL('../../src', import.meta.url)),
  '../../../inspector-parity/fixtures/scenario_virtual_users'
)
const files = readdirSync(join(root, 'src'))
  .filter((file) => file.endsWith('.ts'))
  .map((file) => join(root, 'src', file))

const inspectFixture = () =>
  inspect(createRecordingLogger(), files, {
    rootDir: root,
    tsconfig: join(root, 'tsconfig.json'),
  })

for (const engine of availableEngines()) {
  describe(`scenario steps name their virtual user (${engine})`, () => {
    // `const { dana } = virtualUsers` then `{ virtualUser: dana }` was read as
    // naming nobody, so the scenario recorded no cast and every step was
    // anyone's.
    test('a virtual user destructured from virtualUsers names the step, under its key', async () => {
      const state = await withEngine(engine, inspectFixture)
      const meta = state.workflows.meta.dispatchWork as any
      assert.ok(meta, 'the scenario was not found')
      const byStep = Object.fromEntries(
        (meta.steps as any[])
          .filter((step) => step.stepName)
          .map((step) => [
            step.stepName,
            step.virtualUser ?? step.options?.virtualUser,
          ])
      )
      assert.deepEqual(byStep, {
        'Dana raises a job': 'dana',
        'Theo closes the job': 'theo',
        'Anyone reads the job': undefined,
      })
      assert.deepEqual([...(meta.virtualUsers ?? [])].sort(), ['dana', 'theo'])
    })
  })
}
