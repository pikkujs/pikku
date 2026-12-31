import { deserialize, serialize } from 'node:v8'
import { CronJob } from 'cron'
import type { CoreUserSession } from '@pikku/core/types'
import type {
  ScheduledTaskInfo,
  ScheduledTaskSummary,
} from '@pikku/core/services'
import type { ScheduledTaskRun, ScheduledTaskRuns } from '@pikku/core/scheduler'
import { SchedulerService } from '@pikku/core/services'
import { parseDurationString } from '@pikku/core/utils'
import { pikkuState, getSingletonServices } from '@pikku/core/state'
import { runScheduledTask } from '@pikku/core/scheduler'
import { getScheduledTasks } from '@pikku/core/scheduler'
import { rpcService } from '@pikku/core/rpc'
import { traceWire } from '@pikku/core/trace'

interface DelayedTask {
  taskId: string
  rpcName: string
  payload: Uint8Array
  scheduledFor: Date
  timer: ReturnType<typeof setTimeout>
}

type ScheduledInvocation = Pick<ScheduledTaskInfo, 'data' | 'session'>

const encodeInvocation = (input: ScheduledInvocation): Uint8Array => {
  try {
    return serialize(input)
  } catch {
    throw new DOMException(
      'The scheduled RPC input and session must be serializable',
      'DataCloneError'
    )
  }
}

const decodeInvocation = (bytes: Uint8Array): ScheduledInvocation =>
  deserialize(bytes)

const RUN_HISTORY_LIMIT = 50

const getLogger = () => {
  return pikkuState(null, 'package', 'singletonServices')!.logger
}

/**
 * In-memory SchedulerService implementation.
 * Uses CronJob for recurring tasks and setTimeout for delayed RPCs.
 */
export class InMemorySchedulerService extends SchedulerService {
  private cronJobs = new Map<string, CronJob>()
  private delayedTasks = new Map<string, DelayedTask>()
  private taskRuns = new Map<string, ScheduledTaskRun[]>()
  private idCounter = 0

  async init(): Promise<void> {}

  /**
   * Schedule a one-off delayed RPC. The input and session must support
   * Node's serialization API. A byte view is copied when the call is scheduled.
   */
  async scheduleRPC(
    delay: number | string,
    rpcName: string,
    data?: any,
    session?: CoreUserSession,
    traceparent?: string
  ): Promise<string> {
    const delayMs =
      typeof delay === 'string' ? parseDurationString(delay) : delay
    const payload = encodeInvocation({ data, session })
    const taskId = `inmem-${++this.idCounter}-${Date.now()}`
    const scheduledFor = new Date(Date.now() + delayMs)

    const run = async () => {
      this.delayedTasks.delete(taskId)
      try {
        const snapshot = decodeInvocation(payload)
        const wire = { ...traceWire(traceparent), session: snapshot.session }
        const rpc = rpcService.getContextRPCService(
          getSingletonServices(),
          wire,
          false
        )
        await rpc.rpcWithWire(rpcName, snapshot.data, wire)
      } catch (err: unknown) {
        getLogger().error(
          `Failed to execute delayed RPC '${rpcName}': ${String(err)}`
        )
      }
    }
    // `run` catches and logs every error itself, so nothing can reject
    const timer = setTimeout(() => {
      void run()
    }, delayMs)

    this.delayedTasks.set(taskId, {
      taskId,
      rpcName,
      payload,
      scheduledFor,
      timer,
    })

    return taskId
  }

  async unschedule(taskId: string): Promise<boolean> {
    const task = this.delayedTasks.get(taskId)
    if (task) {
      clearTimeout(task.timer)
      this.delayedTasks.delete(taskId)
      return true
    }
    return false
  }

  async getTask(taskId: string): Promise<ScheduledTaskInfo | null> {
    const task = this.delayedTasks.get(taskId)
    if (!task) return null
    const { rpcName, scheduledFor, payload } = task
    // Node can decode a Buffer as a view into the serialized bytes.
    const { data, session } = decodeInvocation(Uint8Array.from(payload))
    return {
      taskId,
      rpcName,
      scheduledFor: new Date(scheduledFor),
      data,
      session,
      status: 'scheduled',
    }
  }

  async getAllTasks(): Promise<ScheduledTaskSummary[]> {
    return Array.from(this.delayedTasks.values()).map((t) => ({
      taskId: t.taskId,
      rpcName: t.rpcName,
      scheduledFor: new Date(t.scheduledFor),
    }))
  }

  async getTaskRuns(): Promise<Record<string, ScheduledTaskRuns>> {
    const runs: Record<string, ScheduledTaskRuns> = {}
    for (const [name, job] of this.cronJobs) {
      const history = this.taskRuns.get(name) ?? []
      runs[name] = {
        nextRun: job.isActive ? job.nextDate().toJSDate() : null,
        lastRun: history[0] ?? null,
        history: [...history],
      }
    }
    return runs
  }

  async close(): Promise<void> {
    await this.stop()
    // Clear delayed tasks
    for (const [, task] of this.delayedTasks) {
      clearTimeout(task.timer)
    }
    this.delayedTasks.clear()
  }

  /**
   * Start recurring scheduled tasks. Safe to call again: a task that is
   * already running is left alone, so a host that starts the scheduler and an
   * app lifecycle that also starts it do not run every task twice.
   */
  async start(): Promise<void> {
    const scheduledTasks = getScheduledTasks()
    for (const [, task] of scheduledTasks) {
      if (this.cronJobs.has(task.name)) continue
      this.startCronJob(task.name, task.schedule)
    }
  }

  /**
   * Stop all recurring CronJobs.
   */
  async stop(): Promise<void> {
    for (const [, job] of this.cronJobs) {
      await job.stop()
    }
    this.cronJobs.clear()
  }

  private startCronJob(name: string, schedule: string) {
    const job = new CronJob(
      schedule,
      async () => {
        const startedAt = new Date()
        try {
          getLogger().info(`Running scheduled task: ${name}`)
          await runScheduledTask({ name })
          getLogger().debug(`Completed scheduled task: ${name}`)
          this.recordRun(name, startedAt, 'completed', null)
        } catch (err: unknown) {
          const skipped =
            err instanceof Error && err.name === 'ScheduledTaskSkippedError'
          this.recordRun(
            name,
            startedAt,
            skipped ? 'skipped' : 'failed',
            err instanceof Error ? err.message : String(err)
          )
          if (!skipped) {
            getLogger().error(`Scheduled task '${name}' failed: ${String(err)}`)
          }
        }
      },
      null,
      true
    )
    this.cronJobs.set(name, job)
  }

  private recordRun(
    name: string,
    startedAt: Date,
    status: ScheduledTaskRun['status'],
    error: string | null
  ) {
    const history = this.taskRuns.get(name) ?? []
    history.unshift({
      startedAt,
      status,
      durationMs: Date.now() - startedAt.getTime(),
      error,
    })
    history.length = Math.min(history.length, RUN_HISTORY_LIMIT)
    this.taskRuns.set(name, history)
  }
}
