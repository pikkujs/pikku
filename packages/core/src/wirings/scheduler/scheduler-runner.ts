import type { PikkuRawWire, CoreUserSession } from '../../types/core.types.js'
import type { CoreScheduledTask } from './scheduler.types.js'
import { getErrorResponse, PikkuError } from '../../errors/error-handler.js'
import {
  getSingletonServices,
  getCreateWireServices,
  pikkuState,
} from '../../pikku-state.js'
import { addFunction, runPikkuFunc } from '../../function/function-runner.js'
import { intersectScopes } from '../../scopes.js'
import { continueTrace } from '../../trace.js'
import {
  PikkuSessionService,
  createMiddlewareSessionWireProps,
} from '../../services/user-session-service.js'
import type {
  CorePikkuFunctionConfig,
  CorePikkuFunctionSessionless,
} from '../../function/functions.types.js'

/** Parameters for {@link runScheduledTask}: the task's name, an optional session to run it with, and an optional W3C trace to continue. */
export type RunScheduledTasksParams = {
  name: string
  session?: CoreUserSession
  traceparent?: string
}

/**
 * Registers a function to run on a cron schedule.
 *
 * The task only runs once a scheduler service (or a platform cron trigger
 * calling {@link runScheduledTask}) drives it; wiring alone schedules nothing.
 * The function receives no input, and can call `scheduledTask.skip()` on its
 * wire to end the run early.
 *
 * Registration needs the metadata `pikku` generates for the task. When none is
 * found the wiring is skipped with a warning rather than throwing.
 *
 * @param scheduledTask - The task's unique name, cron `schedule`, function, and optional middleware.
 * @throws {Error} When a task with the same name is already wired.
 *
 * @example snippet: wireScheduler
 */
export const wireScheduler = <
  PikkuFunctionConfig extends CorePikkuFunctionConfig<
    CorePikkuFunctionSessionless<void, void>
  >,
>(
  scheduledTask: CoreScheduledTask<PikkuFunctionConfig>
) => {
  const meta = pikkuState(null, 'scheduler', 'meta')
  const taskMeta = meta[scheduledTask.name]
  if (!taskMeta) {
    console.warn(
      `[pikku] Skipping scheduled task '${scheduledTask.name}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }
  addFunction(taskMeta.pikkuFuncId, {
    func: scheduledTask.func.func,
    auth: scheduledTask.func.auth,
    scopes: scheduledTask.func.scopes,
    permissions: scheduledTask.func.permissions,
    middleware: scheduledTask.func.middleware,
    tags: scheduledTask.func.tags,
  })

  const tasks = pikkuState(null, 'scheduler', 'tasks')
  if (tasks.has(scheduledTask.name)) {
    throw new Error(`Scheduled task already exists: ${scheduledTask.name}`)
  }
  tasks.set(scheduledTask.name, scheduledTask)
}

/** Thrown by {@link runScheduledTask} when no task, or no generated metadata, exists for the requested name. */
export class ScheduledTaskNotFoundError extends PikkuError {
  constructor(title: string) {
    super(`Scheduled task not found: ${title}`)
  }
}

class ScheduledTaskSkippedError extends PikkuError {
  constructor(taskName: string, reason?: string) {
    super(
      `Scheduled task '${taskName}' was skipped${reason ? `: ${reason}` : ''}`
    )
    this.name = 'ScheduledTaskSkippedError'
  }
}

/**
 * Runs one wired scheduled task now. Scheduler services and platform cron handlers call this on each tick.
 *
 * When `session` is given it is placed on the wire, so the function and its
 * middleware see that user. A bound task resolves its account instead and rejects a caller.
 *
 * @param params - See {@link RunScheduledTasksParams}. A missing or invalid `traceparent` starts a new trace.
 * @throws {ScheduledTaskNotFoundError} When the task or its metadata is missing.
 * @throws The error the function threw, including the one `scheduledTask.skip()` raises, so the caller can tell a skip from a failure.
 */
export async function runScheduledTask({
  name,
  session,
  traceparent,
}: RunScheduledTasksParams): Promise<void> {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  const trace = continueTrace(traceparent)
  const scopedLogger =
    singletonServices.logger.scope?.(trace.traceId) ?? singletonServices.logger
  const task = pikkuState(null, 'scheduler', 'tasks').get(name)
  const meta = pikkuState(null, 'scheduler', 'meta')[name]

  if (!task) {
    throw new ScheduledTaskNotFoundError(`Scheduled task not found: ${name}`)
  }
  if (!meta) {
    throw new ScheduledTaskNotFoundError(
      `Scheduled task meta not found: ${name}`
    )
  }

  if (task.serviceAccount !== meta.serviceAccount) {
    throw new Error(
      `Stale service account binding for scheduled task '${name}'. Regenerate the project.`
    )
  }
  const userSession = new PikkuSessionService(
    task.serviceAccount === undefined
      ? singletonServices.sessionStore
      : undefined
  )
  if (task.serviceAccount !== undefined) {
    const { scopeService, auth } = singletonServices
    const account = task.serviceAccount
    if (session !== undefined) {
      throw new Error(
        `Scheduled task '${name}' cannot use both a caller and a service account`
      )
    }
    const identityProvider = await auth?.()
    if (
      !account ||
      !meta.serviceAccountRoles?.length ||
      !scopeService ||
      !identityProvider?.resolveServiceAccount
    ) {
      throw new Error(
        `Service account '${account}' cannot be resolved for '${name}'`
      )
    }
    const userId = await identityProvider.resolveServiceAccount(account)
    if (!userId) throw new Error(`Missing service account '${account}'`)
    const [roles, assigned, grants] = await Promise.all([
      scopeService.listRoles(),
      scopeService.listUserRoles(userId),
      scopeService.resolveScopes(userId),
    ])
    const ceiling = meta.serviceAccountRoles.flatMap((roleName) => {
      const role = roles.find(
        (r) => r.name === roleName && r.system && r.declared !== false
      )
      if (!role)
        throw new Error(
          `Unavailable role '${roleName}' for service account '${account}'`
        )
      return assigned.includes(roleName) ? role.scopes : []
    })
    userSession.setInitial({
      userId,
      serviceAccount: account,
      scopes: intersectScopes(grants, ceiling),
    })
    scopedLogger.info({
      event: 'scheduler_service_account',
      task: name,
      serviceAccount: account,
      userId,
    })
  } else if (session) {
    await userSession.set(session)
  }

  const wire: PikkuRawWire = {
    traceId: trace.traceId,
    trace,
    scheduledTask: {
      name,
      schedule: task.schedule,
      executionTime: new Date(),
      skip: (reason?: string) => {
        throw new ScheduledTaskSkippedError(name, reason)
      },
    },
    ...createMiddlewareSessionWireProps(userSession),
  }

  try {
    scopedLogger.info(
      `Running schedule task: ${name} | schedule: ${task.schedule}`
    )

    await runPikkuFunc('scheduler', meta.name, meta.pikkuFuncId, {
      singletonServices,
      createWireServices,
      data: () => undefined,
      inheritedMiddleware: meta.middleware,
      wireMiddleware: task.middleware,
      tags: task.tags,
      wire,
      sessionService: userSession,
      packageName: meta.packageName,
    })
  } catch (e: any) {
    const errorResponse = getErrorResponse(e)
    if (errorResponse != null) {
      scopedLogger.error(e)
    }
    throw e
  }
}

/** Every wired scheduled task, keyed by name. Scheduler services read this to know what to schedule. */
export const getScheduledTasks = () => {
  return pikkuState(null, 'scheduler', 'tasks')
}
