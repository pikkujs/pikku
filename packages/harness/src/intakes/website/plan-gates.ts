import { HarnessInfraError } from '../../engine/finding.js'
import { pikkuHarnessGate } from '../../harness.js'
import type { HarnessFinding, PikkuHarnessGate } from '../../harness.types.js'
import { planReviewGate } from '../../intake.js'
import type { PlanReview } from '../../pi/plan-reviewer.js'
import { evidenceProblems } from './plan-evidence.js'
import {
  PLAN_FILE,
  planReviewContext,
  readPlan,
  type PlannedChange,
} from './plan.js'
import {
  WEBSITE_PLAN_REVIEW_QUESTION,
  websitePlanShapeProblems,
} from './plan-rules.js'

export { PLAN_FILE }

/** Runs `check` on a plan the gate can read, and gives the findings it names. */
const onPlan =
  (
    rule: string,
    check: (plan: PlannedChange[], worktree: string) => string[]
  ) =>
  (worktree: string): HarnessFinding[] => {
    const plan = readPlan(worktree)
    if (!plan) return []
    return check(plan, worktree).map((message) => ({
      file: PLAN_FILE,
      severity: 'high',
      rule,
      message,
    }))
  }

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
    onPlan('plan/shape', websitePlanShapeProblems)(gate.worktree),
})

/** A model reads the plan against the planning rules, after the cheap gates. A website's. */
export const websitePlanReviewGate: PikkuHarnessGate<{
  planReview?: PlanReview
}> = planReviewGate({
  name: 'plan-review',
  question: WEBSITE_PLAN_REVIEW_QUESTION,
  context: async (worktree) => {
    const plan = readPlan(worktree)
    if (!plan)
      throw new HarnessInfraError(
        'precondition',
        `There is no plan for the reviewer to read in ${PLAN_FILE}: run a plan structure gate before it`
      )
    return planReviewContext(plan)
  },
})
