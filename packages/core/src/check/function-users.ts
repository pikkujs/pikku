/**
 * Who uses a function, joined from the generated meta. `pikku graph` prints it
 * and a check asks it through `meta.usersOf`, so both see the same project.
 */
export type FunctionUser = {
  kind:
    | 'http'
    | 'channel'
    | 'messaging'
    | 'scheduler'
    | 'queue'
    | 'trigger'
    | 'triggerSource'
    | 'mcpTool'
    | 'mcpResource'
    | 'mcpPrompt'
    | 'cli'
    | 'workflow'
    | 'workflowStep'
    | 'agentTool'
    | 'function'
  /** What names the wiring: `GET /todos`, a channel or queue name, a workflow id. */
  name: string
  /** Wiring-specific facts (method, route, auth, cron, step name ...). */
  detail: Record<string, unknown>
  /** The wiring's own middleware chain, as the meta recorded it. */
  middleware: string[]
}

/**
 * The meta the join reads. Each field is the record the generated file or the
 * inspector state holds, so the entries are read loosely.
 */
export type FunctionUserSources = {
  functions?: unknown
  http?: unknown
  channels?: unknown
  messaging?: unknown
  schedulers?: unknown
  queues?: unknown
  triggers?: unknown
  triggerSources?: unknown
  mcpTools?: unknown
  mcpResources?: unknown
  mcpPrompts?: unknown
  /** The CLI programs, by name. */
  cliPrograms?: unknown
  workflows?: unknown
  /** The workflows' graphs, where they are held apart from their meta. */
  workflowGraphs?: unknown
  agents?: unknown
}

type Entries<T> = Array<[string, T]>

/** The state may hold a Map or a plain record for the same field. */
const entriesOf = <T>(value: unknown): Entries<T> => {
  if (!value) return []
  if (value instanceof Map) return [...value.entries()] as Entries<T>
  return Object.entries(value as Record<string, T>)
}

type MiddlewareRef = {
  type: string
  route?: string
  tag?: string
  name?: string
}
type WireLike = { pikkuFuncId?: string; middleware?: MiddlewareRef[] }

const refString = (ref: MiddlewareRef): string =>
  ref.type === 'http'
    ? `http:${ref.route}`
    : ref.type === 'tag'
      ? `tag:${ref.tag}`
      : `wire:${ref.name}`

const refs = (list: MiddlewareRef[] | undefined): string[] =>
  (list ?? []).map(refString)

const getFrom = <T>(value: unknown, key: string): T | undefined => {
  if (!value) return undefined
  if (value instanceof Map) return value.get(key) as T | undefined
  return (value as Record<string, T>)[key]
}

/** Walks workflow DSL steps, which nest inside branches, fanouts and parallel groups. */
const dslRpcSteps = (
  steps: unknown,
  out: Array<{ step: string; id: string }> = []
): Array<{ step: string; id: string }> => {
  if (!Array.isArray(steps)) return out
  for (const s of steps as Array<Record<string, any>>) {
    if (!s || typeof s !== 'object') continue
    if (s.type === 'rpc' && typeof s.rpcName === 'string') {
      out.push({ step: s.stepName ?? s.rpcName, id: s.rpcName })
    } else if (s.type === 'scenarioStep' && typeof s.stepFunc === 'string') {
      out.push({ step: s.stepName ?? s.stepFunc, id: s.stepFunc })
    }
    for (const key of ['children', 'body', 'elseSteps'])
      dslRpcSteps(s[key], out)
    for (const b of s.branches ?? []) dslRpcSteps(b?.steps, out)
    for (const c of s.cases ?? []) dslRpcSteps(c?.steps, out)
  }
  return out
}

/** The wire methods of a scenario whose second argument is a function it drives. */
const DRIVING_WIRE_METHODS = new Set([
  'do',
  'given',
  'when',
  'then',
  'expectEventually',
])

/** Function nodes of every workflow, from the graph form, falling back to the DSL steps. */
export const workflowSteps = (
  sources: FunctionUserSources,
  workflowName: string
): Array<{ step: string; id: string }> => {
  type Graph = { nodes?: Record<string, any>; steps?: unknown }
  const workflow = getFrom<Graph>(sources.workflows, workflowName)
  // The generated file is the graph; the inspector state holds it apart.
  const graph = getFrom<Graph>(sources.workflowGraphs, workflowName) ?? workflow
  if (graph?.nodes) {
    return Object.entries(graph.nodes).flatMap(([nodeId, n]) => {
      // A scenario's calls of the functions it drives are `wireCall` nodes:
      // `[stepName, functionId, …]`.
      const id =
        n?.flow === 'wireCall' && DRIVING_WIRE_METHODS.has(n.method)
          ? n.args?.[1]
          : n?.rpcName
      return typeof id === 'string' ? [{ step: n.stepName ?? nodeId, id }] : []
    })
  }
  return dslRpcSteps(workflow?.steps)
}

/** Every wiring, workflow step, agent and function that uses `functionId`. */
export const functionUsers = (
  sources: FunctionUserSources,
  functionId: string
): FunctionUser[] => {
  const users: FunctionUser[] = []
  const add = (user: FunctionUser) => users.push(user)
  const mine = (w: WireLike | null | undefined) => w?.pikkuFuncId === functionId

  for (const [method, routes] of entriesOf<Record<string, any>>(sources.http)) {
    for (const [route, w] of entriesOf<any>(routes)) {
      if (!mine(w)) continue
      add({
        kind: 'http',
        name: `${method.toUpperCase()} ${route}`,
        detail: {
          method,
          route,
          auth: w.auth ?? null,
          requiresSession: w.requiresSession ?? null,
          sse: w.sse ?? false,
        },
        middleware: refs(w.middleware),
      })
    }
  }

  for (const [name, c] of entriesOf<any>(sources.channels)) {
    const handlers: Array<[string, WireLike | null | undefined]> = [
      ['connect', c.connect],
      ['disconnect', c.disconnect],
      ['message', c.message],
    ]
    for (const [action, routes] of entriesOf<Record<string, WireLike>>(
      c.messageWirings
    )) {
      for (const [key, w] of entriesOf<WireLike>(routes)) {
        handlers.push([`${action}.${key}`, w])
      }
    }
    for (const [handler, w] of handlers) {
      if (!mine(w)) continue
      add({
        kind: 'channel',
        name,
        detail: { handler, route: c.route, auth: c.auth ?? null },
        middleware: refs([...(c.middleware ?? []), ...(w?.middleware ?? [])]),
      })
    }
  }

  for (const [name, g] of entriesOf<any>(sources.messaging)) {
    if (!mine(g)) continue
    add({
      kind: 'messaging',
      name,
      detail: { type: g.type, route: g.route ?? null, auth: g.auth ?? null },
      middleware: refs(g.middleware),
    })
  }

  for (const [name, t] of entriesOf<any>(sources.schedulers)) {
    if (!mine(t)) continue
    add({
      kind: 'scheduler',
      name,
      detail: {
        schedule: t.schedule ?? null,
        ...(t.serviceAccount ? { serviceAccount: t.serviceAccount } : {}),
      },
      middleware: refs(t.middleware),
    })
  }

  for (const [name, q] of entriesOf<any>(sources.queues)) {
    if (!mine(q)) continue
    add({ kind: 'queue', name, detail: {}, middleware: refs(q.middleware) })
  }

  for (const [name, t] of entriesOf<any>(sources.triggers)) {
    if (!mine(t)) continue
    add({ kind: 'trigger', name, detail: {}, middleware: refs(t.middleware) })
  }
  for (const [name, t] of entriesOf<any>(sources.triggerSources)) {
    if (!mine(t)) continue
    add({ kind: 'triggerSource', name, detail: {}, middleware: [] })
  }

  const mcp: Array<[FunctionUser['kind'], unknown]> = [
    ['mcpTool', sources.mcpTools],
    ['mcpResource', sources.mcpResources],
    ['mcpPrompt', sources.mcpPrompts],
  ]
  for (const [kind, group] of mcp) {
    for (const [name, e] of entriesOf<any>(group)) {
      if (!mine(e)) continue
      add({
        kind,
        name,
        detail: { surface: e.surface ?? null },
        middleware: refs(e.middleware),
      })
    }
  }

  const walkCli = (
    program: string,
    path: string[],
    commands: Record<string, any> | undefined
  ) => {
    for (const [cmd, c] of entriesOf<any>(commands)) {
      const here = [...path, cmd]
      if (mine(c)) {
        add({
          kind: 'cli',
          name: `${program} ${here.join(' ')}`,
          detail: { program, command: here },
          middleware: refs(c.middleware),
        })
      }
      walkCli(program, here, c.subcommands)
    }
  }
  for (const [program, p] of entriesOf<any>(sources.cliPrograms)) {
    walkCli(program, [], p?.commands)
  }

  let workflowName: string | null = null
  for (const [name, wf] of entriesOf<any>(sources.workflows)) {
    if (mine(wf)) {
      workflowName = name
      add({
        kind: 'workflow',
        name,
        detail: {},
        middleware: refs(wf.middleware),
      })
    }
    for (const s of workflowSteps(sources, name)) {
      if (s.id === functionId) {
        add({
          kind: 'workflowStep',
          name,
          detail: { workflow: name, step: s.step },
          middleware: [],
        })
      }
    }
  }

  for (const [name, a] of entriesOf<any>(sources.agents)) {
    if ((a?.tools ?? []).includes(functionId)) {
      add({ kind: 'agentTool', name, detail: {}, middleware: [] })
    }
  }

  for (const [id, other] of entriesOf<any>(sources.functions)) {
    if (id === functionId) continue
    const invokes = other.invokes ?? []
    if (invokes.includes(functionId)) {
      add({
        kind: 'function',
        name: id,
        detail: { via: 'invokes' },
        middleware: [],
      })
    }
    if (workflowName && (other.startsWorkflows ?? []).includes(workflowName)) {
      add({
        kind: 'function',
        name: id,
        detail: { via: 'startsWorkflows', workflow: workflowName },
        middleware: [],
      })
    }
  }
  if (workflowName) {
    for (const [name, a] of entriesOf<any>(sources.agents)) {
      if ((a?.workflows ?? []).includes(workflowName)) {
        add({
          kind: 'agentTool',
          name,
          detail: { via: 'workflows', workflow: workflowName },
          middleware: [],
        })
      }
    }
  }

  return users
}
