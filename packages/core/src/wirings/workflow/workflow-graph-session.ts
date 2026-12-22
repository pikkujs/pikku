import { MissingSessionError } from '../../errors/errors.js'
import { getSingletonServices } from '../../pikku-state.js'
import { scheduledSession } from '../../services/scheduled-session.js'
import type { WorkflowRunWire, WorkflowRuntimeMeta } from './workflow.types.js'

async function originalSchedule(wire: WorkflowRunWire) {
  const service = getSingletonServices()?.workflowService
  const seen = new Set<string>()
  let trigger = wire
  while (trigger.parentRunId) {
    const id = trigger.parentRunId
    if (seen.has(id)) throw new MissingSessionError('Invalid workflow parent')
    seen.add(id)
    const parent = await service?.getRun(id)
    if (!parent?.wire || parent.wire.pikkuUserId !== wire.pikkuUserId)
      throw new MissingSessionError('Missing workflow parent or owner mismatch')
    trigger = parent.wire
  }
  if (trigger.type !== 'scheduler' || !trigger.id)
    throw new MissingSessionError('Missing schedule binding')
  return trigger.id
}

/** Function calls load human sessions in the function runner. A graph has no function. */
export async function resolveRunSession(
  wire?: WorkflowRunWire,
  graph?: WorkflowRuntimeMeta
) {
  const userId = wire?.pikkuUserId
  if (!userId) return
  const services = getSingletonServices()
  if (services && (wire.parentRunId || wire.type === 'scheduler')) {
    const trigger = wire.parentRunId ? () => originalSchedule(wire) : wire.id
    if (!trigger) throw new MissingSessionError('Missing schedule binding')
    const session = await scheduledSession(services, trigger, { userId })
    if (session) return session
  }
  if (graph?.auth === false) return
  if (!services?.sessionStore)
    throw new MissingSessionError(
      'workflows that need a session require a sessionStore (for example KyselySessionStore from @pikku/kysely, RedisSessionStore from @pikku/redis or MongoDBSessionStore from @pikku/mongodb; InMemorySessionStore from @pikku/core/services is for local, single-process use only)'
    )
  if (graph) return services.sessionStore.get(userId)
}

export const assertGraphSession = async (
  meta: WorkflowRuntimeMeta,
  wire: WorkflowRunWire
): Promise<void> => {
  const session = await resolveRunSession(wire, meta)
  if (!session && meta.auth !== false)
    throw new MissingSessionError('Authentication required')
}
