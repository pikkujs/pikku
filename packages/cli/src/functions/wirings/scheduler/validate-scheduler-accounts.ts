import type { ScheduledTasksMeta } from '@pikku/core/scheduler'
import { hasScopes } from '@pikku/core/scope'
import type { InspectorState } from '@pikku/inspector'
import { buildFunctionGraph } from '../../commands/graph.js'

/** Resolve bindings once at generation. Runtime permissions may be narrower. */
export function bindSchedulerAccounts(
  state: InspectorState
): ScheduledTasksMeta {
  const tasks: ScheduledTasksMeta = { ...state.scheduledTasks.meta }
  const accounts = new Map(state.serviceAccounts?.map((a) => [a.name, a]))
  const roles = new Map(
    state.systemRoles.definitions.map((r) => [r.name, r.scopes])
  )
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
    const seen = new Set<string>()
    const visit = (id: string, path: string[]) => {
      if (seen.has(id) || !Object.hasOwn(state.functions.meta, id)) return
      seen.add(id)
      const node = graph.get(id) ?? buildFunctionGraph(state, id)
      graph.set(id, node)
      const next = [...path, id]
      for (const scope of node.function.scopes) {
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
      }
    }
    visit(task.pikkuFuncId, [])
    tasks[name] = { ...task, serviceAccountRoles: account.roles }
  }
  return tasks
}
