import type { WorkflowService } from '@pikku/core/workflow'
import { setValidateExitCode } from '../validate/validate-exit-code.js'
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  ValidateInput,
  ValidateOutput,
  explainProject,
  renderValidate,
} from '../validate/validate.js'

export const validate = pikkuSessionlessFunc({
  description:
    'Check this project against every Pikku check that applies to it — app structure, deploy readiness, type-checks, correctness checks, and the published file set of any addon it contains. Prints what was checked, with fix hints for anything wrong, and exits non-zero on any error.',
  input: ValidateInput,
  output: ValidateOutput,
  func: async ({ workflowService }, { explain, ...input }, { rpc }) => {
    if (explain) return explainProject()
    // Typed from @pikku/core directly, as in `pikku all` (PKU942).
    const workflows: WorkflowService = workflowService
    const { runId } = await workflows.startWorkflow(
      'validateWorkflow',
      { ...input, startDir: process.cwd() },
      { type: 'internal' },
      rpc,
      { inline: true }
    )
    const run = await workflows.getRun(runId)
    const report = ValidateOutput.parse(run?.output)
    setValidateExitCode(report)
    return report
  },
})

export { renderValidate }
