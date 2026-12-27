import type { PikkuWorkflowService } from '../pikku-workflow-service.js'
import { NO_COMPENSATE_STATE_PREFIX } from '../workflow-constants.js'
import { RECOVERING_FROM_STATE_PREFIX } from './graph-node-wire.js'
import type { GraphFireInstruction } from './graph-plan.js'

export async function prepareFire(
  workflowService: PikkuWorkflowService,
  runId: string,
  fire: GraphFireInstruction,
  node: { compensate?: unknown }
): Promise<void> {
  if (node.compensate === false) {
    await workflowService.updateRunState(
      runId,
      `${NO_COMPENSATE_STATE_PREFIX}${fire.instanceKey}`,
      true
    )
  }
  const from = fire.recoveringFrom
  if (!from) {
    await workflowService.updateRunState(
      runId,
      `${RECOVERING_FROM_STATE_PREFIX}${fire.instanceKey}`,
      null
    )
    return
  }
  const steps = await workflowService.getRunSteps(runId)
  const failed = steps.find((step) => step.stepName === from.stepName)
  await workflowService.updateRunState(
    runId,
    `${RECOVERING_FROM_STATE_PREFIX}${fire.instanceKey}`,
    { ...from, error: failed?.error ?? { message: 'step failed' } }
  )
  await workflowService.updateRunState(
    runId,
    `${NO_COMPENSATE_STATE_PREFIX}${from.stepName}`,
    true
  )
}
