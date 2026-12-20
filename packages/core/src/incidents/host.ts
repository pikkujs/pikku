import type { CoreUserSession } from '../types/core.types.js'
import type {
  IncidentAccess,
  IncidentCommand,
  IncidentHost,
  IncidentTarget,
  IncidentSubscription,
  IncidentScope,
} from './contracts.js'
import type { IncidentManager } from './manager.js'
import { ForbiddenError } from '../errors/index.js'

type Grant = (
  scope: IncidentScope & { subject: string; type: string },
  access: IncidentAccess,
  session: CoreUserSession
) => Promise<boolean>

/** @example snippet: incidentHost */
export function createIncidentHost(
  catalog: () => Promise<readonly IncidentManager[]>,
  grant: Grant
): IncidentHost {
  const subscriptions = new Set<{
    filter: IncidentSubscription
    emit: (assignment: { assignmentId: string }) => void
  }>()
  const lookup = async (
    target: IncidentTarget,
    access: IncidentAccess,
    session: CoreUserSession
  ) => {
    if (!session.userId) return
    let match: IncidentManager | undefined
    for (const manager of await catalog()) {
      const scope = manager.context()
      if (
        scope.projectId !== target.projectId ||
        scope.stageId !== target.stageId ||
        scope.subject !== target.subject ||
        !(await grant(scope, access, session))
      )
        continue
      if (match) return
      match = manager
    }
    return match
  }
  const worker = async (id: string) => {
    for (const manager of await catalog()) {
      if ((await manager.deliveries()).some((d) => d.id === id)) return manager
    }
  }
  return {
    authorize: async (target, access, session) =>
      !!(await lookup(target, access, session)),
    async bind(input, identity) {
      const target = {
        projectId: input.projectId,
        stageId: input.stageId,
        subject: input.subject,
      }
      const session = { ...identity }
      const authorize = async (access: IncidentAccess) => {
        const manager = await lookup(target, access, session)
        if (!manager) throw new ForbiddenError('Incident access denied')
        return manager
      }
      const bindCommand = (command: IncidentCommand) => ({
        ...command,
        principalId: session.userId!,
      })
      return {
        issues: {
          list: async (q) => (await authorize('issues:read')).issues.list(q),
          get: async (id) => (await authorize('issues:read')).issues.get(id),
          report: async () => {
            throw new ForbiddenError('A trusted producer is required')
          },
          resolve: async (id, c) =>
            (await authorize('issues:manage')).issues.resolve(
              id,
              bindCommand(c)
            ),
          ignore: async (id, c, until) =>
            (await authorize('issues:manage')).issues.ignore(
              id,
              bindCommand(c),
              until
            ),
          requestInvestigation: async (id, c) =>
            (
              await authorize('investigations:request')
            ).issues.requestInvestigation(id, bindCommand(c)),
        },
        incidents: {
          list: async (q) =>
            (await authorize('incidents:read')).incidents.list(q),
          get: async (id) =>
            (await authorize('incidents:read')).incidents.get(id),
          declare: async (id, c, s) =>
            (await authorize('incidents:declare')).incidents.declare(
              id,
              bindCommand(c),
              s
            ),
          acknowledge: async (id, c) =>
            (await authorize('incidents:respond')).incidents.acknowledge(
              id,
              bindCommand(c)
            ),
          escalate: async (id, c, s) =>
            (await authorize('incidents:respond')).incidents.escalate(
              id,
              bindCommand(c),
              s
            ),
          resolve: async (id, c) =>
            (await authorize('incidents:respond')).incidents.resolve(
              id,
              bindCommand(c)
            ),
          requestFix: async (id, c) =>
            (await authorize('incidents:requestFix')).incidents.requestFix(
              id,
              bindCommand(c)
            ),
        },
      }
    },
    async subscribe(filter, emit) {
      const subscription = { filter: { ...filter }, emit }
      subscriptions.add(subscription)
      return () => {
        subscriptions.delete(subscription)
      }
    },
    async due() {
      const ids: string[] = []
      for (const manager of await catalog()) {
        await manager.expire()
        const due = new Set(await manager.due())
        if (!due.size) continue
        for (const job of await manager.deliveries()) {
          if (!due.has(job.id)) continue
          ids.push(job.id)
          for (const { filter, emit } of subscriptions) {
            if (
              filter.event === job.event.event &&
              filter.type === job.event.type
            ) {
              try {
                emit({ assignmentId: job.id })
              } catch {
                /* The durable delivery remains due. */
              }
            }
          }
        }
      }
      return ids
    },
    async claim(id) {
      return (await worker(id))?.claim(id) ?? ''
    },
    async dispatch(id, lease) {
      await (await worker(id))?.dispatch(id, lease)
    },
  }
}
