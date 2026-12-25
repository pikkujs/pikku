import type { ScheduledTasksMeta } from '@pikku/core/scheduler'
import { workflowSteps } from '../../../checks/index.js'
import { hasScopes } from '@pikku/core/scope'
import type { InspectorState } from '@pikku/inspector'
import { buildFunctionGraph, userSources } from '../../commands/graph.js'

/** Resolve bindings once at generation. Runtime permissions may be narrower. */
export function bindSchedulerAccounts(
  state: InspectorState,
  diagnostics: { strict: boolean; warn(message: string): void }
): ScheduledTasksMeta {
  const tasks: ScheduledTasksMeta = { ...state.scheduledTasks.meta }
  const accounts = new Map(state.serviceAccounts?.map((a) => [a.name, a]))
  const roles = new Map(
    state.systemRoles.definitions.map((r) => [r.name, r.scopes])
  )
  const usage = new Map<
    string,
    { grants: Set<string>; required: Set<string> }
  >()
  const graph = new Map<string, ReturnType<typeof buildFunctionGraph>>()
  for (const [name, task] of Object.entries(tasks)) {
    if (task.serviceAccount === undefined) continue
    const account = accounts.get(task.serviceAccount)
    if (!account)
      throw new Error(
        `Scheduled task '${name}' references undeclared service account '${task.serviceAccount}'`
      )
    const grants = account.roles.flatMap((role) => {
      const scopes = roles.get(role)
      if (!scopes)
        throw new Error(
          `Service account '${account.name}' references unknown system role '${role}'`
        )
      return scopes
    })
    const used = usage.get(account.name) ?? {
      grants: new Set(grants),
      required: new Set<string>(),
    }
    usage.set(account.name, used)
    const seen = new Set<string>()
    const visit = (id: string, path: string[]) => {
      if (seen.has(id) || !Object.hasOwn(state.functions.meta, id)) return
      seen.add(id)
      const node = graph.get(id) ?? buildFunctionGraph(state, id)
      graph.set(id, node)
      const next = [...path, id]
      for (const scope of node.function.scopes) {
        used.required.add(scope)
        if (!hasScopes([scope], grants)) {
          throw new Error(
            `Service account '${account.name}' lacks '${scope}' for schedule '${name}' via ${next.join(' → ')}`
          )
        }
      }
      for (const call of node.callees.invokes) visit(call.id, next)
      for (const step of node.callees.workflowSteps) visit(step.id, next)
      for (const child of node.callees.startsWorkflows) {
        const workflow = state.workflows.meta[child.name]
        if (workflow?.pikkuFuncId) visit(workflow.pikkuFuncId, next)
        for (const step of workflowSteps(userSources(state), child.name))
          visit(step.id, [...next, child.name])
      }
    }
    visit(task.pikkuFuncId, [])
    tasks[name] = { ...task, serviceAccountRoles: account.roles }
  }
  for (const [name, { grants, required }] of usage) {
    const excess = [...grants]
      .filter((grant) => !hasScopes([grant], required))
      .sort()
    if (!excess.length) continue
    const message = `Service account '${name}' has grants beyond its statically known schedule calls: ${excess.join(', ')}`
    if (diagnostics.strict) throw new Error(message)
    diagnostics.warn(message)
  }
  return tasks
}
