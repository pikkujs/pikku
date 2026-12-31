import { describe, test } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parsePlanText, validatePlan } from '../../src/lib/change-plan.js'
import { isCloneProject } from '../../src/lib/page-reference.js'
import { cloneProject } from './example-clone.js'
import { removeThrowaways } from './test-support.js'

describe('the example clone project', () => {
  test('is a clone project and its plan is a valid clone plan', async () => {
    const top = await cloneProject()
    assert.ok(isCloneProject(top))
    const text = readFileSync(join(top, 'artifacts/plan.json'), 'utf8')
    assert.strictEqual(
      validatePlan(parsePlanText(text, 'plan'), { clone: true }).length,
      3
    )
    await removeThrowaways()
  })
})
