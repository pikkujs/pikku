import type { z } from 'zod'
import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'
import type { ValidateOutput, ValidateRequest } from '../validate/validate.js'

/**
 * One step per check, in order. The checks are only known once the project has
 * been read, so every step calls the same function with a different check.
 */
export const validateWorkflow = pikkuWorkflowFunc<
  z.infer<typeof ValidateRequest>,
  z.infer<typeof ValidateOutput>
>({
  title: 'Validate',
  auth: false,
  func: async ({}, data, { workflow }) => {
    const plan = await workflow.do('Plan', 'pikkuValidatePlan', data, {
      retries: 0,
    })
    for (const check of plan.checks) {
      await workflow.do(
        `Check ${check.name}`,
        'pikkuValidateCheck',
        { runId: plan.runId, index: check.index },
        { retries: 0 }
      )
    }
    const report = await workflow.do(
      'Report',
      'pikkuValidateReport',
      { runId: plan.runId },
      { retries: 0 }
    )
    return report
  },
})
