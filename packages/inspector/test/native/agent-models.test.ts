import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRecordingLogger } from '../../src/native/diagnostics.js'
import { inspect } from '../../src/native/inspect.js'
import { availableEngines, withEngine } from './test-engines.js'

for (const engine of availableEngines()) {
  test(`model declarations and capability diagnostics (${engine})`, async (t) => {
    const rootDir = mkdtempSync(join(tmpdir(), 'pikku-models-'))
    t.after(() => rmSync(rootDir, { recursive: true, force: true }))
    const tsconfig = join(rootDir, 'tsconfig.json')
    writeFileSync(tsconfig, '{}')
    const models = join(rootDir, 'models.ts')
    const agents = join(rootDir, 'agents.ts')
    writeFileSync(
      models,
      `
      import { defineModel as declare } from '#pikku/agent'
      export const fast = declare({ name: 'Fast', description: 'Short answers' })
      export const bad = declare({ name: 'Bad', description: 'Unknown', capabilities: ['magic'] })
      export const dynamic = declare({ name: 'Dynamic', description: getDescription() })
      const hidden = declare({ name: 'Hidden', description: 'Private' })
    `
    )
    writeFileSync(
      agents,
      `
      import { defineModel, pikkuAgent } from '#pikku/agent'
      export const fast = defineModel({ name: 'Fast', description: 'Short answers' })
      export const assistant = pikkuAgent({
        name: 'Assistant', description: 'Tool use', goal: 'Answer',
        model: 'fast', tools: [ref('workflow:checkout')],
      })
      export const other = pikkuAgent({
        name: 'Other', description: 'Direct', goal: 'Answer', model: 'test/direct',
      })
    `
    )
    const logger = createRecordingLogger()
    const state = await withEngine(engine, () =>
      inspect(logger, [agents, models], { rootDir, tsconfig })
    )
    assert.deepEqual(state.agents.models, {
      fast: { name: 'Fast', description: 'Short answers' },
    })
    assert.ok(
      state.serviceAggregation.requiredServices.has('agentModelResolver')
    )
    const errors = logger.diagnostics
      .filter((d) => d.level === 'critical' && d.code === 'PKU146')
      .map((d) => d.message)
    for (const expected of [
      "requires model 'fast' to declare 'tools'",
      "uses undeclared model 'test/direct'",
      "Duplicate model alias 'fast'",
      "unknown capability 'magic'",
      "Model 'dynamic' requires a literal",
      'Declare a model with export const',
    ]) {
      assert.ok(
        errors.some((message) => message.includes(expected)),
        `${expected}\n${errors.join('\n')}`
      )
    }
  })
}
