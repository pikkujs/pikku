import { describe, test } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parsePlanText, validatePlan } from '../../src/lib/change-plan.js'
import { WILDWOMAN_PLANS, wildwomanProject } from '../lib/wildwoman.js'
import { removeThrowaways } from '../lib/test-support.js'

describe('the wildwoman fixture', () => {
  for (const plan of WILDWOMAN_PLANS)
    test(`plan ${plan} is a valid clone plan`, async () => {
      const top = await wildwomanProject(plan)
      const text = readFileSync(join(top, 'artifacts/plan.json'), 'utf8')
      assert.ok(validatePlan(parsePlanText(text, plan), { clone: true }).length)
      await removeThrowaways()
    })
})
