import type { CoreUserSession } from '../types/core.types.js'
import type {
  IncidentAccess,
  IncidentCommand,
  IncidentConfirmationLookup,
  IncidentHost,
  IncidentTarget,
  IncidentSubscription,
  IncidentScope,
  IncidentWorkflowGrant,
} from './contracts.js'
import type { IncidentManager } from './manager.js'
import { applyConfirmation, commandChecks, toolAccess } from './confirmed.js'
import { ForbiddenError } from '../errors/index.js'

type Grant = (
  scope: IncidentScope & { subject: string; type: string },
  access: IncidentAccess,
  session: CoreUserSession
) => Promise<boolean>

function sameGroup(
  a: ReturnType<IncidentManager['context']>,
  b: ReturnType<IncidentManager['context']>
) {
  return (
    a.organizationId === b.organizationId &&
    a.projectId === b.projectId &&
    a.stageId === b.stageId &&
    a.tenantId === b.tenantId &&
    a.subject === b.subject &&
    a.type === b.type
  )
}

/** @example snippet: incidentHost */
export function createIncidentHost(
  catalog: () => Promise<readonly IncidentManager[]>,
  grant: Grant,
  workflowGrant?: IncidentWorkflowGrant,
  confirmation?: IncidentConfirmationLookup
): IncidentHost {
  const subscriptions = new Map<
    string,
    {
      filter: IncidentSubscription
      emit: (assignment: { assignmentId: string }) => void
    }
  >()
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
  const approval = async (
    manager: IncidentManager,
    name: string,
    filter: IncidentSubscription
  ) => {
    const allowed = await workflowGrant?.(manager.context(), name, {
      ...filter,
    })
    if (!allowed || !Number.isSafeInteger(allowed.since) || allowed.since < 0)
      return
    const { name: workflowName, graphHash } = allowed.workflow ?? {}
    if (
      typeof workflowName !== 'string' ||
      !workflowName.trim() ||
      workflowName.length > 512 ||
      typeof graphHash !== 'string' ||
      !graphHash.trim() ||
      graphHash.length > 512
    )
      return
    return { since: allowed.since, workflow: { name: workflowName, graphHash } }
  }
  const assignment = async (name: string, id: string, read: boolean) => {
    for (const manager of await catalog()) {
      const stored = await manager.workflowEvent(name, id, read)
      if (!stored?.workflow || stored.event.schemaVersion !== 1) continue
      const { event, workflow } = stored
      const grant = await approval(manager, name, {
        type: event.type,
        event: event.event,
      })
      if (
        grant &&
        event.at >= grant.since &&
        workflow.name === grant.workflow.name &&
        workflow.graphHash === grant.workflow.graphHash
      )
        return { manager, event }
    }
    throw new ForbiddenError('Incident workflow access denied')
  }
  return {
    async executeConfirmed(tool, input, identity) {
      const session = { ...identity }
      const { projectId, stageId, subject, confirmationId, id } = input
      const target = { projectId, stageId, subject }
      const denied = () => new ForbiddenError('Incident confirmation denied')
      if (
        !confirmation ||
        !Object.hasOwn(toolAccess, tool) ||
        typeof confirmationId !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(confirmationId)
      )
        throw denied()
      const current = async () => {
        const manager = await lookup(target, toolAccess[tool], session)
        if (
          !manager ||
          !(await grant(manager.context(), `incidentTools:${tool}`, session))
        )
          throw denied()
        return manager
      }
      const manager = await current()
      const original = manager.context()
      const load = () =>
        confirmation({ ...original }, tool, confirmationId, session)
      const decision = await load()
      if (!decision) throw denied()
      return applyConfirmation(
        manager,
        tool,
        { ...target, id, confirmationId },
        session.userId!,
        { ...decision },
        async () => {
          const latest = await load()
          const scope = (await current()).context()
          if (!sameGroup(scope, original)) throw denied()
          return latest
        }
      )
    },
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
      const recheck = async (
        access: IncidentAccess,
        original: ReturnType<IncidentManager['context']>
      ) => {
        const current = await authorize(access)
        if (!sameGroup(current.context(), original))
          throw new ForbiddenError('Incident access denied')
      }
      const read = async <T>(
        access: 'issues:read' | 'incidents:read',
        load: (manager: IncidentManager) => Promise<T>
      ) => {
        const manager = await authorize(access)
        const original = manager.context()
        const result = await load(manager)
        await recheck(access, original)
        return result
      }
      const execute = async <T>(
        access: IncidentAccess,
        command: IncidentCommand,
        run: (manager: IncidentManager, bound: IncidentCommand) => Promise<T>
      ) => {
        const bound = { ...command, principalId: session.userId! }
        const manager = await authorize(access)
        const original = manager.context()
        commandChecks.set(bound, {
          recheck: () => recheck(access, original),
        })
        return run(manager, bound)
      }
      return {
        issues: {
          list: (q) => read('issues:read', (manager) => manager.issues.list(q)),
          get: (id) => read('issues:read', (manager) => manager.issues.get(id)),
          report: async () => {
            throw new ForbiddenError('A trusted producer is required')
          },
          resolve: (id, c) =>
            execute('issues:manage', c, ({ issues }, cmd) =>
              issues.resolve(id, cmd)
            ),
          ignore: (id, c, until) =>
            execute('issues:manage', c, ({ issues }, cmd) =>
              issues.ignore(id, cmd, until)
            ),
          requestInvestigation: (id, c) =>
            execute('investigations:request', c, ({ issues }, cmd) =>
              issues.requestInvestigation(id, cmd)
            ),
        },
        incidents: {
          list: (q) =>
            read('incidents:read', (manager) => manager.incidents.list(q)),
          get: (id) =>
            read('incidents:read', (manager) => manager.incidents.get(id)),
          declare: (id, c, s) =>
            execute('incidents:declare', c, ({ incidents }, cmd) =>
              incidents.declare(id, cmd, s)
            ),
          acknowledge: (id, c) =>
            execute('incidents:respond', c, ({ incidents }, cmd) =>
              incidents.acknowledge(id, cmd)
            ),
          escalate: (id, c, s) =>
            execute('incidents:respond', c, ({ incidents }, cmd) =>
              incidents.escalate(id, cmd, s)
            ),
          resolve: (id, c) =>
            execute('incidents:respond', c, ({ incidents }, cmd) =>
              incidents.resolve(id, cmd)
            ),
          requestFix: (id, c) =>
            execute('incidents:requestFix', c, ({ incidents }, cmd) =>
              incidents.requestFix(id, cmd)
            ),
        },
      }
    },
    async subscribe(filter, emit, name) {
      if (!name?.trim() || name.length > 512 || subscriptions.has(name))
        throw new Error('Missing or duplicate incident trigger name')
      const registration = {
        filter: { type: filter.type, event: filter.event },
        emit,
      }
      subscriptions.set(name, registration)
      return () => {
        if (subscriptions.get(name) === registration) subscriptions.delete(name)
      }
    },
    async handoff(name, id, start) {
      const { manager } = await assignment(name, id, false)
      await manager.handoff(name, id, async (input, options) => {
        await assignment(name, id, true)
        return start(input, options)
      })
    },
    async assignment(name, id) {
      const { event } = await assignment(name, id, true)
      const { principalId: _, reason: __, ...envelope } = event
      return envelope
    },
    async due() {
      const ids: string[] = []
      for (const manager of await catalog()) {
        await manager.expire()
        ids.push(...(await manager.due()))
      }
      return ids
    },
    async pollWorkflows() {
      if (!subscriptions.size || !workflowGrant) return
      let failed = 0
      for (const manager of await catalog()) {
        for (const [name, { filter, emit }] of subscriptions) {
          if (
            manager.context().type !== filter.type &&
            !filter.event.startsWith('issue.') &&
            filter.event !== 'investigation.requested'
          )
            continue
          try {
            const start = await approval(manager, name, filter)
            if (!start) continue
            const assignmentId = await manager.offerWorkflow(
              name,
              filter,
              start
            )
            if (assignmentId && subscriptions.get(name)?.emit === emit)
              emit({ assignmentId })
          } catch {
            failed++
          }
        }
      }
      if (failed)
        throw new Error(
          `Failed to poll ${failed} incident workflow subscriptions`
        )
    },
    async claim(id) {
      return (await worker(id))?.claim(id) ?? ''
    },
    async dispatch(id, lease) {
      await (await worker(id))?.dispatch(id, lease)
    },
  }
}
