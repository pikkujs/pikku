import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pikkuHarnessGate, type HarnessFinding } from '@pikku/harness'
import { parsePlanText, validatePlan } from './change-plan.js'
import { isCloneProject } from './page-reference.js'

/** Where the intake agent writes its plan; the gate reads it from the checkout it runs in. */
const PLAN_FILE = 'artifacts/plan.json'
const MAX_PLAN_BYTES = 500_000

const structureFinding = (message: string): HarnessFinding => ({
  file: PLAN_FILE,
  severity: 'high',
  rule: 'plan/structure',
  message,
})

/** The plan in the checkout, checked for its structure: what `pikku changes file --plan` checks. */
const structureFindings = (worktree: string): HarnessFinding[] => {
  const path = join(worktree, PLAN_FILE)
  if (!existsSync(path))
    return [structureFinding(`${PLAN_FILE} is missing: write the plan there`)]
  if (statSync(path).size > MAX_PLAN_BYTES)
    return [
      structureFinding(
        `${PLAN_FILE} is larger than ${MAX_PLAN_BYTES / 1000} KB: a plan is a list of changes, not the content`
      ),
    ]
  try {
    validatePlan(parsePlanText(readFileSync(path, 'utf8'), PLAN_FILE), {
      clone: isCloneProject(worktree),
    })
    return []
  } catch (error) {
    return [
      structureFinding(error instanceof Error ? error.message : String(error)),
    ]
  }
}

/** The plan file is a valid plan: its structure, dependencies and specialists. */
export const planStructureGate = pikkuHarnessGate({
  name: 'plan-structure',
  description: 'The plan file is a valid plan',
  failOn: 'high',
  writes: [],
  func: async (_services, _data, { gate }) => structureFindings(gate.worktree),
})
