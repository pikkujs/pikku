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
  data?: any
  session?: CoreUserSession
  scheduledFor: Date
  timer: ReturnType<typeof setTimeout>
}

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
   * Schedule a one-off delayed RPC call via setTimeout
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
    const taskId = `inmem-${++this.idCounter}-${Date.now()}`
    const scheduledFor = new Date(Date.now() + delayMs)

    const run = async () => {
      this.delayedTasks.delete(taskId)
      try {
        // An RPC, not a cron task. `runScheduledTask` looks the name up in the
        // scheduler's task registry, which only ever holds wired cron tasks —
        // so every internally-scheduled RPC died here as
        // ScheduledTaskNotFoundError. The one that matters most is
        // `pikkuWorkflowSleeper`: it is registered by the workflow service as a
        // function, and it is what wakes a run from `workflow.sleep`. With the
        // wake-up lost to a swallowed log line, an async workflow run stopped
        // at its first sleep and stayed `running` forever.
        //
        // `data` has to be forwarded for the same reason. The sleeper is called
        // with `{ runId, stepId }` and cannot identify the sleeping step
        // without it — it was captured in `delayedTasks` but never passed on.
        // This matches what the BullMQ and pg-boss schedulers already do:
        // enqueue `{ rpcName, data, session }` and invoke the RPC with it.
        const services = getSingletonServices()
        const wire = traceWire(traceparent)
        const rpc = rpcService.getContextRPCService(
          services as any,
          wire,
          false
        ) as {
          rpcWithWire: (
            name: string,
            data: unknown,
            callWire: typeof wire
          ) => Promise<unknown>
        }
        // The function runs on this hop's span. `invoke` would add a call span
        // under it, and nothing runs on the hop, so the function's parent would
        // be a span nobody saw instead of the one that scheduled it.
        await rpc.rpcWithWire(rpcName, data, wire)
      } catch (err: unknown) {
        getLogger().error(`Failed to execute delayed RPC '${rpcName}': ${err}`)
      }
    }
    // `run` catches and logs every error itself, so nothing can reject
    const timer = setTimeout(() => {
      void run()
    }, delayMs)

    this.delayedTasks.set(taskId, {
      taskId,
      rpcName,
      data,
      session,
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
    return {
      taskId: task.taskId,
      rpcName: task.rpcName,
      scheduledFor: task.scheduledFor,
      data: task.data,
      session: task.session,
      status: 'scheduled',
    }
  }

  async getAllTasks(): Promise<ScheduledTaskSummary[]> {
    return Array.from(this.delayedTasks.values()).map((t) => ({
      taskId: t.taskId,
      rpcName: t.rpcName,
      scheduledFor: t.scheduledFor,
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
            getLogger().error(`Scheduled task '${name}' failed: ${err}`)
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
