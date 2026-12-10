import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  pikkuHarnessGate,
  planReviewGate,
  type HarnessFinding,
  type PikkuHarnessGate,
} from '@pikku/harness'
import type { PlanReview } from '@pikku/harness/pi'
import { HarnessInfraError } from '@pikku/harness/engine'
import {
  validatePlan,
  parsePlanText,
  type PlannedChange,
} from '../lib/change-plan.js'
import { isCloneProject } from '../lib/page-reference.js'
import { evidenceProblems } from '../lib/plan-evidence.js'
import {
  PLAN_REVIEW_QUESTION,
  planReviewContext,
  planShapeProblems,
} from '../lib/plan-shape.js'

/** Where the intake agent writes its plan; the gates read it from the checkout they run in. */
export const PLAN_FILE = 'artifacts/plan.json'
const MAX_PLAN_BYTES = 500_000

const finding = (rule: string, message: string): HarnessFinding => ({
  file: PLAN_FILE,
  severity: 'high',
  rule,
  message,
})

type Read = { plan: PlannedChange[] } | { findings: HarnessFinding[] }

/** The plan in the checkout, checked for its structure: what `pikku changes file --plan` checks first. */
const readPlan = (worktree: string): Read => {
  const path = join(worktree, PLAN_FILE)
  if (!existsSync(path))
    return {
      findings: [
        finding(
          'plan/structure',
          `${PLAN_FILE} is missing: write the plan there`
        ),
      ],
    }
  if (statSync(path).size > MAX_PLAN_BYTES)
    return {
      findings: [
        finding(
          'plan/structure',
          `${PLAN_FILE} is larger than ${MAX_PLAN_BYTES / 1000} KB: a plan is a list of changes, not the content`
        ),
      ],
    }
  try {
    const plan = validatePlan(
      parsePlanText(readFileSync(path, 'utf8'), PLAN_FILE),
      {
        clone: isCloneProject(worktree),
      }
    )
    return { plan }
  } catch (error) {
    return {
      findings: [
        finding(
          'plan/structure',
          error instanceof Error ? error.message : String(error)
        ),
      ],
    }
  }
}

/** Runs `check` on a plan that has its structure right, and gives the findings it names. */
const onPlan =
  (
    rule: string,
    check: (plan: PlannedChange[], worktree: string) => string[]
  ) =>
  (worktree: string): HarnessFinding[] => {
    const read = readPlan(worktree)
    if ('findings' in read) return []
    return check(read.plan, worktree).map((message) => finding(rule, message))
  }

/** The plan is a valid plan: its structure, dependencies, specialists and pages. Generic. */
export const planStructureGate = pikkuHarnessGate({
  name: 'plan-structure',
  description: 'The plan file is a valid plan',
  failOn: 'high',
  writes: [],
  func: async (_services, _data, { gate }) => {
    const read = readPlan(gate.worktree)
    return 'findings' in read ? read.findings : []
  },
})

/** Every citation in the plan's evidence is in the capture. A website's. */
export const planEvidenceGate = pikkuHarnessGate({
  name: 'plan-evidence',
  description: "The plan's evidence is in the capture",
  failOn: 'high',
  writes: [],
  func: async (_services, _data, { gate }) =>
    onPlan('plan/evidence', evidenceProblems)(gate.worktree),
})

/** The plan has the shape the planning rules ask for, as far as code can check. A website's. */
export const planShapeGate = pikkuHarnessGate({
  name: 'plan-shape',
  description: 'The plan follows the planning rules code can check',
  failOn: 'high',
  writes: [],
  func: async (_services, _data, { gate }) =>
    onPlan('plan/shape', planShapeProblems)(gate.worktree),
})

/** A model reads the plan against the planning rules, after the cheap gates. A website's. */
export const websitePlanReviewGate: PikkuHarnessGate<{
  planReview?: PlanReview
}> = planReviewGate({
  name: 'plan-review',
  question: PLAN_REVIEW_QUESTION,
  context: async (worktree) => {
    const read = readPlan(worktree)
    if ('findings' in read)
      throw new HarnessInfraError(
        'precondition',
        `There is no valid plan for the reviewer to read (${read.findings[0]!.message}): run the plan-structure gate before it`
      )
    return planReviewContext(read.plan)
  },
})
