/**
 * Generates type definitions for scheduler wirings
 */
export const serializeSchedulerTypes = (
  functionTypesImportPath: string,
  middlewareTypesImportPath: string,
  { addon = false, rolesImport }: { addon?: boolean; rolesImport?: string } = {}
) => {
  return `/**
 * Scheduler-specific type definitions for tree-shaking optimization
 */

${addon ? '' : `import { wireScheduler as wireSchedulerCore } from '@pikku/core/scheduler'\n`}${
    addon
      ? ''
      : `import { CoreScheduledTask } from '@pikku/core/scheduler'
export { runScheduledTask, type RunScheduledTasksParams } from '@pikku/core/scheduler'
import type { PikkuFunctionConfig } from '${functionTypesImportPath}'
import type { PikkuMiddleware } from '${middlewareTypesImportPath}'

${rolesImport ? `import type { ServiceAccountName } from '${rolesImport}'` : 'type ServiceAccountName = never'}
type SchedulerWiring = Omit<CoreScheduledTask<PikkuFunctionConfig<void, void, 'session' | 'rpc'>, PikkuMiddleware>, 'serviceAccount'> & {
  serviceAccount?: ServiceAccountName
}
`
  }${
    addon
      ? ''
      : `
/**
 * Registers a scheduled task with the Pikku framework.
 * An optional service account supplies the identity for each tick.
 *
 * @param task - Scheduled task definition with cron expression and handler
 *
 * @example snippet: wireScheduler
 */
export const wireScheduler = (task: SchedulerWiring) => {
  wireSchedulerCore(task as any)
}
`
  }`
}
