import { pikkuSessionlessFunc } from '#pikku/function'
import { assetGraph } from '@pikku/harness'
import type { InspectorState } from '@pikku/inspector'
import type { FunctionMeta } from '@pikku/core/services'
import type { FunctionUser } from '@pikku/core/check'
import {
  functionUsers,
  workflowSteps,
  type FunctionUserSources,
} from '../../checks/index.js'

/**
 * `pikku graph <functionId>`: everything the generated meta says about one
 * function, joined. It reads nothing the inspector did not already record, so
 * every edge here is one the inspector could see. The build refuses what would
 * hide an edge: computed rpc and workflow names (PKU941, PKU943), a wire passed
 * to another function (PKU942), and a call to a function or workflow that does
 * not exist (PKU944). So a function that builds is fully described here, apart
 * from callers outside the project.
 */

/** The slices of the inspector state the join reads. */
export type GraphState = Pick<
  InspectorState,
  | 'functions'
  | 'http'
  | 'channels'
  | 'messaging'
  | 'scheduledTasks'
  | 'queueWorkers'
  | 'triggers'
  | 'mcpEndpoints'
  | 'cli'
  | 'workflows'
  | 'agents'
  | 'middleware'
  | 'permissions'
>

export type GraphDefinition = {
  id: string
  description: string | null
  sourceFile: string | null
}

export type GraphGate = {
  /** `tag:x`, `http:/api/*` or `wire:name`: how the meta names the group. */
  ref: string
  /** The middleware or permission definitions behind it. Empty when none were recorded. */
  definitions: GraphDefinition[]
}

export type GraphCaller = FunctionUser

export type FunctionGraph = {
  function: {
    id: string
    description: string | null
    sourceFile: string | null
    bodyStart: number | null
    bodyEnd: number | null
    services: string[] | null
    servicesOptimized: boolean | null
    input: string | null
    output: string | null
    sessionless: boolean
    auth: boolean | null
    expose: boolean
    scopes: string[]
    featureFlag: string | null
    /** Set when this function is the body of a workflow. */
    workflow: string | null
  }
  callers: GraphCaller[]
  callees: {
    invokes: Array<{ id: string; description: string | null }>
    startsWorkflows: Array<{ name: string; description: string | null }>
    /** Steps, when this function is a workflow's body. */
    workflowSteps: Array<{
      step: string
      id: string
      description: string | null
    }>
  }
  gates: {
    permissions: GraphGate[]
    /** `addGlobalPermission` registrations: they apply to every function. */
    globalPermissions: GraphDefinition[]
    middleware: GraphGate[]
    /** Files with a top-level `addGlobalMiddleware`: the meta names files, not definitions. */
    globalMiddlewareFiles: string[]
    scopes: string[]
  }
}

type Entries<T> = Array<[string, T]>

/** The state may hold a Map or a plain record for the same field. */
const entriesOf = <T>(value: unknown): Entries<T> => {
  if (!value) return []
  if (value instanceof Map) return [...value.entries()] as Entries<T>
  return Object.entries(value as Record<string, T>)
}

const valuesOf = <T>(value: unknown): T[] =>
  entriesOf<T>(value).map((e) => e[1])

const getFrom = <T>(value: unknown, key: string): T | undefined => {
  if (!value) return undefined
  if (value instanceof Map) return value.get(key) as T | undefined
  return (value as Record<string, T>)[key]
}

type MiddlewareRef = {
  type: string
  route?: string
  tag?: string
  name?: string
}

const refString = (ref: MiddlewareRef): string =>
  ref.type === 'http'
    ? `http:${ref.route}`
    : ref.type === 'tag'
      ? `tag:${ref.tag}`
      : `wire:${ref.name}`

type Definition = {
  description?: string
  sourceFile?: string
}

const asDefinition = (
  id: string,
  def: Definition | undefined
): GraphDefinition => ({
  id,
  description: def?.description ?? null,
  sourceFile: def?.sourceFile ?? null,
})

/** Edit distance, for near matches on a mistyped id. */
const distance = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const next = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
      prev = row[j]
      row[j] = next
    }
  }
  return row[b.length]
}

export const nearMatches = (ids: string[], wanted: string): string[] => {
  const w = wanted.toLowerCase()
  return ids
    .map((id) => {
      const lower = id.toLowerCase()
      const contains = lower.includes(w) || w.includes(lower)
      return { id, score: contains ? 0 : distance(lower, w) }
    })
    .filter((m) => m.score === 0 || m.score <= Math.max(2, w.length / 3))
    .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
    .slice(0, 5)
    .map((m) => m.id)
}

/** Resolves a middleware group reference to the definitions it stands for. */
const resolveMiddleware = (
  state: GraphState,
  ref: MiddlewareRef
): GraphDefinition[] => {
  const middleware = state.middleware
  const definitions = middleware?.definitions
  const instances = middleware?.instances
  const viaGroup = (group: { instanceIds?: string[] } | undefined) =>
    (group?.instanceIds ?? []).map((instanceId) => {
      const definitionId =
        getFrom<{ definitionId: string }>(instances, instanceId)
          ?.definitionId ?? instanceId
      return asDefinition(
        definitionId,
        getFrom<Definition>(definitions, definitionId)
      )
    })
  if (ref.type === 'tag') {
    return viaGroup(getFrom(middleware?.tagMiddleware, ref.tag ?? ''))
  }
  if (ref.type === 'http') {
    return viaGroup(getFrom(state.http?.routeMiddleware, ref.route ?? ''))
  }
  const def = getFrom<Definition>(definitions, ref.name ?? '')
  return def ? [asDefinition(ref.name ?? '', def)] : []
}

const describe = (meta: Record<string, FunctionMeta> | undefined, id: string) =>
  meta?.[id]?.description ?? null

/** The slices of the state the shared join reads, under the names it gives them. */
export const userSources = (state: GraphState): FunctionUserSources => ({
  functions: state.functions?.meta,
  http: state.http?.meta,
  channels: state.channels?.meta,
  messaging: state.messaging?.meta,
  schedulers: state.scheduledTasks?.meta,
  queues: state.queueWorkers?.meta,
  triggers: state.triggers?.meta,
  triggerSources: state.triggers?.sourceMeta,
  mcpTools: state.mcpEndpoints?.toolsMeta,
  mcpResources: state.mcpEndpoints?.resourcesMeta,
  mcpPrompts: state.mcpEndpoints?.promptsMeta,
  cliPrograms: state.cli?.meta?.programs,
  workflows: state.workflows?.meta,
  workflowGraphs: state.workflows?.graphMeta,
  agents: state.agents?.agentsMeta,
})

export const buildFunctionGraph = (
  state: GraphState,
  functionId: string
): FunctionGraph => {
  const fnMeta = state.functions?.meta as Record<string, FunctionMeta>
  const m = fnMeta?.[functionId]
  if (!m) {
    const near = nearMatches(Object.keys(fnMeta ?? {}), functionId)
    throw new Error(
      `Function not found: ${functionId}` +
        (near.length ? `. Did you mean: ${near.join(', ')}?` : '')
    )
  }

  const sources = userSources(state)
  const callers = functionUsers(sources, functionId)
  const workflowName =
    callers.findLast((caller) => caller.kind === 'workflow')?.name ?? null

  const invokes = (m.invokes ?? []).map((id) => ({
    id,
    description: describe(fnMeta, id),
  }))
  const workflowsMeta = state.workflows?.meta as Record<string, any> | undefined
  const startsWorkflows = (m.startsWorkflows ?? []).map((name) => ({
    name,
    description: workflowsMeta?.[name]?.description ?? null,
  }))
  const steps = workflowName
    ? workflowSteps(sources, workflowName).map((s) => ({
        step: s.step,
        id: s.id,
        description: describe(fnMeta, s.id),
      }))
    : []
  const permissionDefs = state.permissions?.definitions
  const permissions: GraphGate[] = (m.permissions ?? []).map((p) => {
    const def = getFrom<Definition>(permissionDefs, p.name)
    return {
      ref: `wire:${p.name}`,
      definitions: def ? [asDefinition(p.name, def)] : [],
    }
  })

  // The function's own chain, then each wiring's, without repeating a group.
  const seen = new Set<string>()
  const middleware: GraphGate[] = []
  const allRefs: MiddlewareRef[] = [
    ...((m.middleware ?? []) as MiddlewareRef[]),
  ]
  const wiringRefs = new Set(callers.flatMap((c) => c.middleware))
  for (const ref of wiringRefs) {
    const [type, rest] = [
      ref.slice(0, ref.indexOf(':')),
      ref.slice(ref.indexOf(':') + 1),
    ]
    allRefs.push(
      type === 'http'
        ? { type, route: rest }
        : type === 'tag'
          ? { type, tag: rest }
          : { type: 'wire', name: rest }
    )
  }
  for (const ref of allRefs) {
    const key = refString(ref)
    if (seen.has(key)) continue
    seen.add(key)
    const definitions = resolveMiddleware(state, ref)
    middleware.push({ ref: key, definitions })
  }

  const globalPermissions = valuesOf<{ definitionIds?: string[] }>(
    state.permissions?.global
  ).flatMap((g) =>
    (g.definitionIds ?? []).map((id) =>
      asDefinition(id, getFrom<Definition>(permissionDefs, id))
    )
  )
  const globalMiddlewareFiles = [
    ...((state.middleware?.globalFiles as Iterable<string> | undefined) ?? []),
  ].sort()

  return {
    function: {
      id: functionId,
      description: m.description ?? null,
      sourceFile: m.sourceFile ?? null,
      bodyStart: m.bodyStart ?? null,
      bodyEnd: m.bodyEnd ?? null,
      services: m.services?.services ?? null,
      servicesOptimized: m.services?.optimized ?? null,
      input: m.inputSchemaName ?? null,
      output: m.outputSchemaName ?? null,
      sessionless: m.sessionless === true,
      auth: m.auth ?? null,
      expose: m.expose === true,
      scopes: m.scopes ?? [],
      featureFlag: m.featureFlag ?? null,
      workflow: workflowName,
    },
    callers,
    callees: { invokes, startsWorkflows, workflowSteps: steps },
    gates: {
      permissions,
      globalPermissions,
      middleware,
      globalMiddlewareFiles,
      scopes: m.scopes ?? [],
    },
  }
}

const list = (items: string[]) => (items.length ? items.join(', ') : 'none')

/** A short human form of the graph. `--json` carries everything. */
export const formatFunctionGraph = (g: FunctionGraph): string => {
  const f = g.function
  const lines = [
    `${f.id}${f.description ? `  ${f.description}` : ''}`,
    `  ${f.sourceFile ?? '?'}${f.bodyStart ? `:${f.bodyStart}-${f.bodyEnd}` : ''}`,
    `  input ${f.input ?? '-'}  output ${f.output ?? '-'}  ${f.sessionless ? 'sessionless' : 'session'}  services ${list(f.services ?? [])}`,
    '',
    `callers (${g.callers.length})`,
    ...g.callers.map((c) => {
      const extra = Object.entries(c.detail)
        .filter(([, v]) => v !== null && v !== false)
        .map(
          ([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`
        )
        .join(' ')
      return `  ${c.kind.padEnd(12)} ${c.name}${extra ? `  (${extra})` : ''}`
    }),
    '',
    'callees',
    ...g.callees.invokes.map((i) => `  invokes      ${i.id}`),
    ...g.callees.startsWorkflows.map((w) => `  starts       ${w.name}`),
    ...g.callees.workflowSteps.map(
      (s) => `  step         ${s.step} -> ${s.id}`
    ),
    '',
    'gates',
    `  permissions  ${list(g.gates.permissions.map((p) => p.ref))}`,
    `  global perms ${list(g.gates.globalPermissions.map((p) => p.id))}`,
    `  middleware   ${list(g.gates.middleware.map((m) => m.ref))}`,
    `  scopes       ${list(g.gates.scopes)}`,
  ]
  return lines.join('\n')
}

export function buildAssetGraph(
  state: Pick<InspectorState, 'harness'>,
  mediaType: string
) {
  return {
    mediaType,
    ...assetGraph(Object.values(state.harness?.harnessesMeta ?? {}), mediaType),
  }
}

export type GraphInput = {
  functionId: string
  mediaType?: string
  json?: boolean
  output?: string
}

export const pikkuGraph = pikkuSessionlessFunc<GraphInput, void>({
  func: async ({ getInspectorState }, data) => {
    const state = await getInspectorState()
    if (data.mediaType !== undefined) {
      if (data.functionId !== 'asset')
        throw new Error(
          'Use pikku graph asset <mediaType> or pikku graph <functionId>'
        )
      const asset = buildAssetGraph(state, data.mediaType)
      console.log(
        data.json || data.output === 'json'
          ? JSON.stringify(asset)
          : [
              asset.mediaType,
              'Accepted by: ' + (asset.accepts.join(', ') || 'none'),
              'Produced by: ' + (asset.produces.join(', ') || 'none'),
            ].join('\n')
      )
      return
    }
    const graph = buildFunctionGraph(state, data.functionId)
    if (data.json || data.output === 'json') {
      console.log(JSON.stringify(graph))
    } else {
      console.log(formatFunctionGraph(graph))
    }
  },
})
