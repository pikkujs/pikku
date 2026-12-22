import type { AgentMap } from '#pikku/agent'
import { fetch as dispatch, type RunHTTPWiringOptions } from '#pikku/http'
import {
  runScheduledTask,
  type RunScheduledTasksParams,
} from '#pikku/scheduler'
import type { PlatformServicesContext } from '#pikku/setup'

export type DeclaredAgent = keyof AgentMap

export function hostChecks(
  request: Request,
  options: RunHTTPWiringOptions,
  task: RunScheduledTasksParams,
  platform: PlatformServicesContext
) {
  if (platform.requiredServices.includes('schedulerService')) {
    return runScheduledTask(task)
  }
  return dispatch(request, options)
}
