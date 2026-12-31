import type { PikkuRawWire } from '../../types/core.types.js'
import type { CoreQueueWorker, QueueJob, PikkuQueue } from './queue.types.js'
import type {
  CorePikkuFunctionConfig,
  CorePikkuFunctionSessionless,
} from '../../function/functions.types.js'
import { getErrorResponse, PikkuError } from '../../errors/error-handler.js'
import { PikkuMissingMetaError } from '../../errors/errors.js'
import {
  getSingletonServices,
  getCreateWireServices,
  pikkuState,
} from '../../pikku-state.js'
import { addFunction, runPikkuFunc } from '../../function/function-runner.js'
import { resolveQueueJobIdentity } from './queue-identity.js'
import { continueTrace } from '../../trace.js'

class QueueWorkerNotFoundError extends PikkuError {
  constructor(name: string) {
    super(`Queue processor not found: ${name}`)
  }
}

/** Thrown by `queue.fail()` inside a worker. Queue adapters treat it as a failed attempt, so the backend's retry policy applies. */
export class QueueJobFailedError extends PikkuError {
  constructor(jobId: string, reason?: string) {
    super(`Queue job ${jobId} failed${reason ? `: ${reason}` : ''}`)
    this.name = 'QueueJobFailedError'
  }
}

/** Thrown by `queue.discard()` inside a worker. Queue adapters treat it as the end of the job: it is not retried and is not reported as a failure. */
export class QueueJobDiscardedError extends PikkuError {
  constructor(jobId: string, reason?: string) {
    super(`Queue job ${jobId} discarded${reason ? `: ${reason}` : ''}`)
    this.name = 'QueueJobDiscardedError'
  }
}

/**
 * Registers the function that processes jobs on a queue.
 *
 * The worker's function is sessionless: a job has no request to authenticate.
 * The only identity it sees is `queue.pikkuUserId` on its wire, which is set
 * only when the producer's identity claim verifies against the
 * `PIKKU_QUEUE_IDENTITY_SECRET` secret, and is dropped otherwise.
 *
 * Registration needs the metadata `pikku` generates for the queue. When none is
 * found the wiring is skipped with a warning rather than throwing. A queue
 * adapter (BullMQ, pg-boss, SQS, …) picks up registered workers through
 * {@link registerQueueWorkers}.
 *
 * @param queueWorker - The queue name, the function to run per job, and optional worker config and middleware.
 *
 * @example snippet: wireQueue
 */
export const wireQueueWorker = <
  InputData = any,
  OutputData = any,
  PikkuFunctionConfig extends CorePikkuFunctionConfig<
    CorePikkuFunctionSessionless<InputData, OutputData>
  > = CorePikkuFunctionConfig<
    CorePikkuFunctionSessionless<InputData, OutputData>
  >,
>(
  queueWorker: CoreQueueWorker<PikkuFunctionConfig>
) => {
  const meta = pikkuState(null, 'queue', 'meta')
  const processorMeta = meta[queueWorker.name]
  if (!processorMeta) {
    console.warn(
      `[pikku] Skipping queue worker '${queueWorker.name}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }

  addFunction(processorMeta.pikkuFuncId, {
    func: queueWorker.func.func,
    auth: queueWorker.func.auth,
    permissions: queueWorker.func.permissions,
    middleware: queueWorker.func.middleware,
    tags: queueWorker.func.tags,
  })

  const registrations = pikkuState(null, 'queue', 'registrations')
  registrations.set(queueWorker.name, queueWorker)
}

/** Every registered queue worker, keyed by queue name. */
export function getQueueWorkers(): Map<string, CoreQueueWorker> {
  return pikkuState(null, 'queue', 'registrations')
}

/** Unregisters the worker for `name`. Throws when no worker is registered under it. */
export async function removeQueueWorker(name: string): Promise<void> {
  const registrations = pikkuState(null, 'queue', 'registrations')
  const registration = registrations.get(name)

  if (!registration) {
    throw new QueueWorkerNotFoundError(name)
  }

  registrations.delete(name)
}

/** For the log only, so progress that JSON cannot hold never fails the job. */
const progressText = (progress: number | string | object): string => {
  if (typeof progress !== 'object' || progress instanceof Error) {
    return String(progress)
  }
  try {
    return JSON.stringify(progress)
  } catch {
    return String(progress)
  }
}

/**
 * Runs one job through the worker registered for its queue. Queue adapters call this for every job they receive.
 *
 * The job's `pikkuUserId` claim is verified before the function runs; an
 * unsigned or invalid claim is logged and the job runs without one. The function
 * runs with `auth: false`, the worker's middleware, and a `queue` wire carrying
 * `updateProgress`, `fail` and `discard`. It continues the job's `traceparent`,
 * or starts a new trace when the job has no valid one.
 *
 * @param params.job - The job as the adapter received it.
 * @param params.updateProgress - Reports progress to the backend; defaults to logging it.
 * @returns What the worker's function returned.
 * @throws {PikkuMissingMetaError} When no metadata was generated for the queue.
 * @throws {QueueJobFailedError | QueueJobDiscardedError} When the worker called `fail` or `discard`.
 * @throws Whatever the worker threw, after logging it, so the adapter can apply its retry policy.
 */
export async function runQueueJob({
  job,
  updateProgress,
}: {
  job: QueueJob
  updateProgress?: (progress: number | string | object) => Promise<void>
}): Promise<void> {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  const trace = continueTrace(job.traceparent)
  const logger =
    singletonServices.logger.scope?.(trace.traceId) ?? singletonServices.logger

  const meta = pikkuState(null, 'queue', 'meta')
  const processorMeta = meta[job.queueName]
  if (!processorMeta) {
    throw new PikkuMissingMetaError(
      `Missing generated metadata for queue worker '${job.queueName}'`
    )
  }

  const registrations = pikkuState(null, 'queue', 'registrations')
  const queueWorker = registrations.get(job.queueName)
  if (!queueWorker) {
    throw new Error(`Queue worker registration not found for: ${job.queueName}`)
  }

  // knowledge: decisions/security/queue-job-identities-are-signed-at-enqueue.md
  const pikkuUserId = await resolveQueueJobIdentity({
    claimedIdentity: job.pikkuUserId,
    binding: { queueName: job.queueName, jobId: job.id, data: job.data },
    secrets: singletonServices.secrets,
    logger,
  })

  const queue: PikkuQueue = {
    queueName: job.queueName,
    jobId: job.id,
    pikkuUserId,
    updateProgress:
      updateProgress ||
      (async (progress: number | string | object) => {
        logger.info(`Job ${job.id} progress: ${progressText(progress)}`)
      }),
    fail: async (reason?: string) => {
      throw new QueueJobFailedError(job.id, reason)
    },
    discard: async (reason?: string) => {
      throw new QueueJobDiscardedError(job.id, reason)
    },
  }

  try {
    logger.info(`Processing job ${job.id} in queue ${job.queueName}`)

    const wire: PikkuRawWire = {
      traceId: trace.traceId,
      trace,
      queue,
    }

    const result = await runPikkuFunc(
      'queue',
      job.queueName,
      processorMeta.pikkuFuncId,
      {
        singletonServices,
        createWireServices,
        auth: false,
        data: () => job.data,
        inheritedMiddleware: processorMeta.middleware,
        wireMiddleware: queueWorker.middleware,
        tags: queueWorker.tags,
        wire,
      }
    )

    logger.debug(
      `Successfully processed job ${job.id} in queue ${job.queueName}`
    )

    return result
  } catch (error: any) {
    logger.error(
      `Error processing job ${job.id} in queue ${job.queueName}:`,
      error
    )

    const errorResponse = getErrorResponse(error)
    if (errorResponse != null) {
      logger.error('Processed error response:', errorResponse)
    }

    throw error
  }
}
