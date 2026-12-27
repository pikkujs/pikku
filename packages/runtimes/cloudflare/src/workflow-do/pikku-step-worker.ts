import { RPCNotFoundError } from '@pikku/core/rpc'
import { deriveInvocationId, runTraceWire } from '@pikku/core/workflow'
import type { CoreSingletonServices } from '@pikku/core/types'
import type { PikkuDoStepDispatch } from './pikku-workflow-do-service.js'
import type { PikkuWorkflowDO } from './pikku-workflow-do.js'
import type { DurableObjectNamespace } from '@cloudflare/workers-types'

export interface PikkuStepWorkerEnv {
  WORKFLOW_DO: DurableObjectNamespace
}

/**
 * Stateless step worker for the DO orchestrator.
 *
 * Runs as a separate CF Worker (or `WorkerEntrypoint`) bound as the
 * step's per-rpc service binding (e.g. `env['enrich-card']`) from the
 * orchestrator DO. Receives step dispatches via the `run()` RPC,
 * executes the named pikku RPC, and calls back to the originating DO
 * via the `WORKFLOW_DO` namespace.
 *
 * Usage in user code:
 * ```ts
 * import { WorkerEntrypoint } from 'cloudflare:workers'
 * import { PikkuStepWorker } from '@pikku/cloudflare/workflow-do'
 *
 * export default class extends WorkerEntrypoint<Env> {
 *   private worker = new PikkuStepWorker(this.env)
 *   async run(dispatch) { return this.worker.run(dispatch) }
 * }
 * ```
 */
export class PikkuStepWorker<
  Env extends PikkuStepWorkerEnv = PikkuStepWorkerEnv,
> {
  constructor(protected readonly env: Env) {}

  async run(dispatch: PikkuDoStepDispatch): Promise<void> {
    const stub = this.env.WORKFLOW_DO.get(
      this.env.WORKFLOW_DO.idFromString(dispatch.runId)
    ) as unknown as Pick<
      PikkuWorkflowDO,
      'recordStepResult' | 'recordStepError'
    >

    const stepId = await this.beginStep(dispatch)

    let result: unknown
    try {
      result = await this.executeStep(dispatch)
    } catch (e: any) {
      await stub.recordStepError(stepId, {
        ...(e instanceof RPCNotFoundError && e.rpcName === dispatch.rpcName
          ? { missingRPC: dispatch.rpcName }
          : {}),
        name: e?.name,
        message: e?.message ?? String(e),
        stack: e?.stack,
        code: e?.code,
        status: e?.status,
      })
      return
    }
    await stub.recordStepResult(stepId, result)
  }

  /**
   * Resolve the stepId for this dispatch. Default expects the orchestrator
   * to pass `stepId` directly via an extension to the dispatch payload.
   * If your orchestrator only passes stepName, override to look it up.
   */
  protected async beginStep(dispatch: PikkuDoStepDispatch): Promise<string> {
    if (dispatch.stepId) return dispatch.stepId
    throw new Error(
      'PikkuStepWorker.beginStep: dispatch is missing stepId. Override beginStep to resolve stepName → stepId via the orchestrator stub.'
    )
  }

  /**
   * Execute the user's pikku function for this step.
   * Default uses the singleton RPC service.
   */
  protected async executeStep(dispatch: PikkuDoStepDispatch): Promise<unknown> {
    const services = (
      globalThis as unknown as {
        __PIKKU_SINGLETON_SERVICES__?: CoreSingletonServices & {
          rpcService?: {
            rpc(name: string, data: unknown): Promise<unknown>
            rpcWithWire?(
              name: string,
              data: unknown,
              wire: ReturnType<typeof runTraceWire>
            ): Promise<unknown>
          }
        }
      }
    ).__PIKKU_SINGLETON_SERVICES__
    const rpc = services?.rpcService
    if (!rpc) {
      throw new Error(
        'PikkuStepWorker: no pikku RPC service available; set up singleton services in the step worker before dispatching'
      )
    }
    return rpc.rpcWithWire
      ? rpc.rpcWithWire(dispatch.rpcName, dispatch.data, {
          ...runTraceWire(dispatch.traceparent),
          ...(dispatch.stepId
            ? {
                workflowStep: {
                  stepId: dispatch.stepId,
                  runId: dispatch.runId,
                  attemptCount: dispatch.attemptCount ?? 1,
                  invocationId: deriveInvocationId(
                    dispatch.runId,
                    dispatch.stepName
                  ),
                },
              }
            : {}),
          ...(dispatch.pikkuUserId
            ? { pikkuUserId: dispatch.pikkuUserId }
            : {}),
        })
      : rpc.rpc(dispatch.rpcName, dispatch.data)
  }
}
