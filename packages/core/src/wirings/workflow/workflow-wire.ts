import { getDurationInMilliseconds } from '../../time-utils.js'
import { milestoneStepName } from './workflow-constants.js'
import { deriveInvocationId } from './workflow-invocation-id.js'
import type {
  PikkuWorkflowWire,
  StepState,
  WorkflowApprovalOptions,
  WorkflowRun,
} from './workflow.types.js'
import type {
  WorkflowWaitForOptions,
  WorkflowWaitForResult,
} from './dsl/workflow-dsl.types.js'

/** The steps a wire drives, already bound to its run. */
export type WorkflowWireSteps = {
  getRun: () => Promise<WorkflowRun | null | undefined>
  verifyStepName: (stepName: string) => void
  rpcStep: (
    stepName: string,
    rpcName: string,
    data: any,
    options?: any
  ) => Promise<any>
  inlineStep: (stepName: string, fn: any, options?: any) => Promise<any>
  sleepStep: (stepName: string, ms: number) => Promise<void>
  suspendStep: (reason: string) => Promise<void>
  approvalStep: (
    reason: string,
    options: WorkflowApprovalOptions
  ) => Promise<any>
}

/** The `workflowStep` wire of one attempt of a step: its run, step, invocation id and the attempt it replays. */
export const buildWorkflowStepWire = (
  runId: string,
  stepName: string,
  stepState: StepState
) => ({
  runId,
  stepId: stepState.stepId,
  invocationId: deriveInvocationId(runId, stepName),
  attemptCount: stepState.attemptCount,
  fromInvocationId: stepState.fromStepName
    ? deriveInvocationId(runId, stepState.fromStepName)
    : undefined,
})

/**
 * Attempts at 0, every, 2 x every, ... while within `timeout`: a count fixed
 * by the options, so a replay makes exactly the attempts the first pass did.
 */
const waitForAttempts = (every: number, timeout: number): number =>
  every > 0 ? Math.floor(timeout / every) + 1 : 1

export const buildWorkflowWire = (
  name: string,
  runId: string,
  addonNamespace: string | null | undefined,
  steps: WorkflowWireSteps
): PikkuWorkflowWire => {
  const resolveRpcName = (rpcName: string) =>
    addonNamespace && !rpcName.includes(':')
      ? `${addonNamespace}:${rpcName}`
      : rpcName
  return {
    name,
    runId,
    getRun: async () => (await steps.getRun()) as WorkflowRun,

    do: async (stepName: string, rpcName: any, data?: any, options?: any) => {
      steps.verifyStepName(stepName)
      if (typeof rpcName !== 'string') {
        throw new Error(
          `workflow.do('${stepName}'): a step names the function it calls. An inline function is not a step: move it into a pikku function and call it by name (see docs/MIGRATION.md, pikkuWorkflowComplexFunc removed).`
        )
      }
      return await steps.rpcStep(
        stepName,
        resolveRpcName(rpcName),
        data,
        options
      )
    },

    sleep: async (stepName: string, duration: string) => {
      steps.verifyStepName(stepName)
      await steps.sleepStep(stepName, getDurationInMilliseconds(duration))
    },

    suspend: async (reason: string) => {
      steps.verifyStepName(reason)
      await steps.suspendStep(reason)
    },

    milestone: async (name: string) => {
      steps.verifyStepName(name)
      await steps.inlineStep(milestoneStepName(name), async () => ({ name }))
    },

    approval: (async (reason: string, options: WorkflowApprovalOptions) => {
      steps.verifyStepName(reason)
      return await steps.approvalStep(reason, options)
    }) as PikkuWorkflowWire['approval'],

    waitFor: async <TResult, TInput>(
      waitName: string,
      options: WorkflowWaitForOptions<TResult, TInput>
    ): Promise<WorkflowWaitForResult<TResult>> => {
      steps.verifyStepName(waitName)
      const every = getDurationInMilliseconds(options.every)
      const attempts = waitForAttempts(
        every,
        getDurationInMilliseconds(options.timeout)
      )
      let result: TResult = undefined as TResult
      for (let attempt = 1; attempt <= attempts; attempt++) {
        result = await steps.rpcStep(
          `${waitName} #${attempt}`,
          resolveRpcName(options.check),
          options.input
        )
        if (options.until(result)) {
          return { timedOut: false, result, attempts: attempt }
        }
        if (attempt < attempts) {
          await steps.sleepStep(`${waitName} #${attempt} wait`, every)
        }
      }
      return { timedOut: true, result, attempts }
    },
  }
}
