import type {
  WorkflowRunEngine,
  WorkflowRunExtension,
} from '@pikku/core/workflow'
import {
  runHarness,
  type HarnessResult,
  type HarnessWorkflowWire,
  type RunHarnessOptions,
} from './engine.js'

/**
 * What `runHarness` needs besides the wire: the host builds it for each run.
 *
 * `setup` runs again on every pass of a run, a resumed one included, and its
 * answer is not recorded. It has to give the same worktree, base, tools and
 * harness each time for one run (derive them from the request, not from the
 * clock or a search that can move), so a resumed run replays against what it
 * began with. Anything that must be decided once and remembered belongs inside
 * the run, where the engine records it as a step.
 */
export type HarnessRunSetup = Omit<RunHarnessOptions, 'workflow'>

/** The run a harness workflow is starting, as the host sees it. */
export type HarnessRunRequest = {
  /** The harness the workflow names (`pikkuHarnessWorkflowFunc`'s `harness`). */
  harness: string
  /** The workflow's input: what the run was started with. */
  input: unknown
  runId: string
  /** The workflow's name. */
  workflow: string
}

/** The one wire method a harness workflow's graph calls. */
export const RUN_HARNESS_METHOD = 'runHarness'

const nothing = async () => {}

/**
 * The run extension that hosts harness runs on a workflow service:
 * `service.addRunExtension(harnessRunExtension(setup))`.
 *
 * A harness workflow compiles to a graph of one `wireCall` to `runHarness`. A
 * workflow wire gains that method only when its graph names it among its
 * `wireMethods`, so no other workflow can reach it. The method asks `setup`
 * for what the run needs (the worktree, the agent, the tools and the rest are
 * the host's to say) and runs the engine on a wire whose `do` records each
 * closure as an inline step of the run. A step is memoised: a replay of a
 * resumed run finds the agent turns, gate runs and commits it already made.
 */
export const harnessRunExtension =
  (
    setup: (
      request: HarnessRunRequest
    ) => HarnessRunSetup | Promise<HarnessRunSetup>
  ) =>
  (engine: WorkflowRunEngine): WorkflowRunExtension => ({
    attachRunContext: nothing,
    detachRunContext: () => {},
    decorateRunWire: () => {},
    decorateWorkflowWire: (workflowWire, context) => {
      if (!context.workflowMeta?.wireMethods?.includes(RUN_HARNESS_METHOD)) {
        return
      }
      const harnessWire: HarnessWorkflowWire = {
        harnessWorkflow: true,
        getRun: workflowWire.getRun,
        approval: workflowWire.approval,
        do: (stepName, fn, options) => {
          engine.verifyStepName(stepName)
          return engine.inlineStep(context.runId, stepName, fn, options)
        },
      }
      Object.assign(workflowWire, {
        [RUN_HARNESS_METHOD]: async (
          harness: string,
          input: unknown
        ): Promise<HarnessResult> =>
          runHarness({
            ...(await setup({
              harness,
              input,
              runId: context.runId,
              workflow: context.name,
            })),
            workflow: harnessWire,
          }),
      })
      return { methods: [RUN_HARNESS_METHOD] }
    },
    onBeforeRunFunc: nothing,
    onAfterRunFunc: nothing,
  })
