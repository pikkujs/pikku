import {
  IGNORED_REFS,
  extractReferencedNodeIds,
  forEachSource,
} from './graph-input.js'

export function buildTemplateRegex(nodeId: string): RegExp | null {
  if (!nodeId.includes('${')) return null
  const escaped = nodeId
    .split(/\$\{[^}]+\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.+')
  return new RegExp(`^${escaped}$`)
}

export const FANOUT_INSTANCE = /^(.+)\[(\d+)\]$/

export function fanoutInstanceKey(base: string, index: number): string {
  return `${base}[${index}]`
}

export function splitFanoutInstance(
  name: string
): { base: string; index: number } | null {
  const match = FANOUT_INSTANCE.exec(name)
  if (!match) return null
  return { base: match[1]!, index: Number(match[2]!) }
}

export function stripInstanceOrdinal(name: string): string {
  const fanout = splitFanoutInstance(name)
  const withoutItem = fanout ? fanout.base : name
  const hash = withoutItem.lastIndexOf('#')
  if (hash <= 0) return withoutItem
  return /^\d+$/.test(withoutItem.slice(hash + 1))
    ? withoutItem.slice(0, hash)
    : withoutItem
}

export function remapStepNamesToNodeIds(
  stepNames: string[],
  nodes: Record<string, any>,
  graphName: string
): string[] {
  const templatePatterns = new Map<string, RegExp>()
  for (const nodeId of Object.keys(nodes)) {
    const regex = buildTemplateRegex(nodeId)
    if (regex) templatePatterns.set(nodeId, regex)
  }
  return stepNames.map((name) => {
    if (nodes[name]) return name
    const base = stripInstanceOrdinal(name)
    if (base !== name && nodes[base]) return base
    const matches: string[] = []
    for (const [nodeId, regex] of templatePatterns) {
      if (regex.test(base)) matches.push(nodeId)
    }
    if (matches.length > 1) {
      throw new Error(
        `Workflow graph '${graphName}': ambiguous template node match for '${name}' (${matches.join(', ')})`
      )
    }
    if (matches.length === 1) {
      return matches[0]!
    }
    return name
  })
}

export const ENTRY_FROM = '__entry__'

export function closesCycle(
  source: string,
  target: string,
  nodes: Record<string, any>
): boolean {
  const seen = new Set<string>()
  const stack = [target]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur === source) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const next of normalizeNodeTargets(nodes[cur]?.next)) stack.push(next)
    for (const next of recoverTargets(nodes[cur] ?? {})) stack.push(next)
  }
  return false
}

export interface GraphFireInstruction {
  logical: string
  instanceKey: string
  fromStepName?: string
  itemIndex?: number
  recoveringFrom?: { nodeId: string; stepName: string }
}

export function planGraphTransitions(
  nodes: Record<string, any>,
  instances: Array<{ stepName: string; status: string; fromStepName?: string }>,
  branchByStep: Record<string, string>,
  entryNodeIds: string[],
  graphName: string,
  fanoutWidths: Record<string, number> = {},
  recovered: ReadonlySet<string> = new Set()
): {
  toFire: GraphFireInstruction[]
  hasInFlight: boolean
  blockedWaiting: boolean
  /** Nodes that are waiting on something, and the fanned nodes that can never complete. */
  blockedNodes: string[]
} {
  const toLogical = (name: string) =>
    remapStepNamesToNodeIds([name], nodes, graphName)[0]!

  const countByLogical: Record<string, number> = {}
  const instancesByLogical: Record<
    string,
    Array<{ stepName: string; status: string }>
  > = {}
  const consumed = new Set<string>()
  for (const inst of instances) {
    const logical = toLogical(inst.stepName)
    countByLogical[logical] = (countByLogical[logical] ?? 0) + 1
    ;(instancesByLogical[logical] ??= []).push(inst)
    consumed.add(`${inst.fromStepName ?? ENTRY_FROM}->${logical}`)
  }

  const isFanned = (nodeId: string) => Boolean(nodes[nodeId]?.forEach)
  const fanoutComplete = (nodeId: string) => {
    const width = fanoutWidths[nodeId]
    if (width === undefined) return false
    const succeeded = (instancesByLogical[nodeId] ?? []).filter(isDone).length
    return succeeded >= width
  }

  const ignored = (name: string) =>
    recovered.has(name) && nodes[toLogical(name)]?.recover === 'ignore'
  const isDone = (i: { stepName: string; status: string }) =>
    i.status === 'succeeded' || ignored(i.stepName)
  const completed = instances.filter(isDone)
  const completedLogical = new Set<string>()
  for (const inst of completed) {
    const logical = toLogical(inst.stepName)
    if (!isFanned(logical)) completedLogical.add(logical)
  }
  for (const nodeId of Object.keys(fanoutWidths)) {
    if (isFanned(nodeId) && fanoutComplete(nodeId)) completedLogical.add(nodeId)
  }

  const edges: Array<{
    from?: string
    fromKey: string
    fromLogical?: string
    target: string
    recoveringFrom?: { nodeId: string; stepName: string }
  }> = []
  for (const entryId of entryNodeIds) {
    edges.push({ fromKey: ENTRY_FROM, target: entryId })
  }
  for (const inst of instances) {
    if (!recovered.has(inst.stepName)) continue
    const fromLogical = toLogical(inst.stepName)
    for (const target of recoverTargets(nodes[fromLogical])) {
      edges.push({
        from: inst.stepName,
        fromKey: inst.stepName,
        fromLogical,
        target,
        recoveringFrom: { nodeId: fromLogical, stepName: inst.stepName },
      })
    }
  }
  const fannedEdgesEmitted = new Set<string>()
  for (const inst of completed) {
    const fromLogical = toLogical(inst.stepName)
    const node = nodes[fromLogical]
    if (!node?.next) continue
    let from = inst.stepName
    let branchKey = branchByStep[inst.stepName]
    if (isFanned(fromLogical)) {
      if (!completedLogical.has(fromLogical)) continue
      if (fannedEdgesEmitted.has(fromLogical)) continue
      fannedEdgesEmitted.add(fromLogical)
      from = fromLogical
      branchKey = branchByStep[fromLogical] ?? branchByStep[inst.stepName]
    }
    for (const target of resolveNextFromConfig(node.next, branchKey)) {
      edges.push({ from, fromKey: from, fromLogical, target })
    }
  }
  // A zero-width fanout produces no instances at all, so its outgoing edges
  // have no completed instance to hang off — emit them from the logical node.
  for (const [nodeId, width] of Object.entries(fanoutWidths)) {
    if (width !== 0 || fannedEdgesEmitted.has(nodeId)) continue
    const node = nodes[nodeId]
    if (!node?.next) continue
    fannedEdgesEmitted.add(nodeId)
    for (const target of resolveNextFromConfig(
      node.next,
      branchByStep[nodeId]
    )) {
      edges.push({ from: nodeId, fromKey: nodeId, fromLogical: nodeId, target })
    }
  }

  const deadLogical = new Set(
    instances
      .filter((i) => recovered.has(i.stepName) && !isDone(i))
      .map((i) => toLogical(i.stepName))
  )
  const readsDeadNode = (nodeId: string) =>
    nodeDependencies(nodes[nodeId] ?? {}).some((dep) => deadLogical.has(dep))

  const toFire: GraphFireInstruction[] = []
  const plannedFanout = new Set<string>()
  let blockedWaiting = false
  const blockedNodes = new Set<string>()
  const block = (target: string) => {
    blockedWaiting = true
    blockedNodes.add(target)
  }
  for (const edge of edges) {
    const target = edge.target
    const edgeKey = `${edge.fromKey}->${target}`

    // A node reading the output of a failure that was recovered without
    // `'ignore'` has no output to read and never will; waiting on it would
    // leave the run unable to finish.
    if (readsDeadNode(target)) {
      consumed.add(edgeKey)
      continue
    }

    if (isFanned(target)) {
      if (plannedFanout.has(target)) continue
      plannedFanout.add(target)
      if (!areDependenciesSatisfied(nodes[target] ?? {}, completedLogical)) {
        block(target)
        continue
      }
      const width = fanoutWidths[target]
      if (width === undefined) {
        block(target)
        continue
      }
      const existing = instancesByLogical[target] ?? []
      const existingIndexes = new Set(
        existing
          .map((i) => splitFanoutInstance(i.stepName)?.index)
          .filter((index): index is number => index !== undefined)
      )
      const pending: number[] = []
      for (let index = 0; index < width; index++) {
        if (!existingIndexes.has(index)) pending.push(index)
      }
      if (pending.length === 0) continue
      const sequential = nodes[target]?.mode === 'sequential'
      const anyInFlight = existing.some((i) => i.status !== 'succeeded')
      const emit = sequential
        ? anyInFlight
          ? []
          : pending.slice(0, 1)
        : pending
      for (const index of emit) {
        toFire.push({
          logical: target,
          instanceKey: fanoutInstanceKey(target, index),
          fromStepName: edge.from,
          itemIndex: index,
        })
      }
      if (emit.length === 0) block(target)
      continue
    }

    if (consumed.has(edgeKey)) continue
    const visits = countByLogical[target] ?? 0
    const isBackEdge =
      edge.fromLogical !== undefined &&
      closesCycle(edge.fromLogical, target, nodes)
    if (!isBackEdge && !edge.recoveringFrom && visits > 0) {
      consumed.add(edgeKey)
      continue
    }
    if (!areDependenciesSatisfied(nodes[target] ?? {}, completedLogical)) {
      block(target)
      continue
    }
    toFire.push({
      logical: target,
      instanceKey: visits === 0 ? target : `${target}#${visits}`,
      fromStepName: edge.from,
      recoveringFrom: edge.recoveringFrom,
    })
    countByLogical[target] = visits + 1
    consumed.add(edgeKey)
  }

  const hasInFlight = instances.some(
    (i) => !isDone(i) && !recovered.has(i.stepName)
  )
  if (!hasInFlight) {
    for (const nodeId of deadLogical) {
      if (isFanned(nodeId) && nodes[nodeId]?.next && !fanoutComplete(nodeId)) {
        blockedNodes.add(nodeId)
      }
    }
  }

  return {
    toFire,
    hasInFlight,
    blockedWaiting,
    blockedNodes: [...blockedNodes],
  }
}

export function remapBranchKeys(
  branchKeys: Record<string, string>,
  nodes: Record<string, any>,
  graphName: string
): Record<string, string> {
  const templatePatterns = new Map<string, RegExp>()
  for (const nodeId of Object.keys(nodes)) {
    const regex = buildTemplateRegex(nodeId)
    if (regex) templatePatterns.set(nodeId, regex)
  }
  if (templatePatterns.size === 0) return branchKeys
  const remapped: Record<string, string> = {}
  for (const [key, value] of Object.entries(branchKeys)) {
    let mappedKey = key
    if (!nodes[key]) {
      const matches: string[] = []
      for (const [nodeId, regex] of templatePatterns) {
        if (regex.test(key)) matches.push(nodeId)
      }
      if (matches.length > 1) {
        throw new Error(
          `Workflow graph '${graphName}': ambiguous template branch key match for '${key}' (${matches.join(', ')})`
        )
      }
      if (matches.length === 1) {
        mappedKey = matches[0]!
      }
    }
    remapped[mappedKey] = value
  }
  return remapped
}

export function resolveNextFromConfig(
  next: unknown,
  branchKey?: string
): string[] {
  if (!next) return []

  if (typeof next === 'string') return [next]
  if (Array.isArray(next)) return next

  if (typeof next === 'object' && next !== null) {
    if (!branchKey || !(branchKey in next)) return []
    const branchNext = (next as Record<string, string | string[]>)[branchKey]!
    return Array.isArray(branchNext) ? branchNext : [branchNext]
  }

  return []
}

export const FOREACH_MODES = new Set(['parallel', 'sequential'])

export const recoverTargets = (node: { recover?: unknown }): string[] =>
  node.recover === 'ignore' ? [] : normalizeNodeTargets(node.recover)

export const recoversFailure = (
  node: { recover?: unknown } | undefined
): boolean => !!node?.recover

export function normalizeNodeTargets(value: unknown): string[] {
  if (!value) return []
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string')
  if (typeof value === 'object') {
    const targets: string[] = []
    for (const branchTarget of Object.values(
      value as Record<string, unknown>
    )) {
      targets.push(...normalizeNodeTargets(branchTarget))
    }
    return targets
  }
  return []
}

export function validateGraphReferences(
  graphName: string,
  nodes: Record<string, any>,
  entryNodes: string[]
): void {
  const nodeIds = new Set(Object.keys(nodes))

  for (const entryId of entryNodes) {
    if (!nodeIds.has(entryId)) {
      throw new Error(
        `Workflow graph '${graphName}': entry node '${entryId}' is not defined`
      )
    }
  }

  for (const [nodeId, node] of Object.entries(nodes)) {
    const inputRefs = extractReferencedNodeIds(node.input).filter(
      (id) => !IGNORED_REFS.has(id)
    )
    for (const refId of inputRefs) {
      if (!nodeIds.has(refId)) {
        throw new Error(
          `Workflow graph '${graphName}': node '${nodeId}' references unknown node '${refId}' in input`
        )
      }
    }

    if (node.forEach !== undefined) {
      const source = forEachSource(node)
      if (!source) {
        throw new Error(
          `Workflow graph '${graphName}': node '${nodeId}' forEach must reference a node`
        )
      }
      if (!IGNORED_REFS.has(source.$ref) && !nodeIds.has(source.$ref)) {
        throw new Error(
          `Workflow graph '${graphName}': node '${nodeId}' references unknown node '${source.$ref}' in forEach`
        )
      }
      if (node.mode !== undefined && !FOREACH_MODES.has(node.mode)) {
        throw new Error(
          `Workflow graph '${graphName}': node '${nodeId}' has an unknown forEach mode '${node.mode}'`
        )
      }
    } else if (node.mode !== undefined) {
      throw new Error(
        `Workflow graph '${graphName}': node '${nodeId}' sets mode '${node.mode}' without a forEach`
      )
    }

    const nextTargets = normalizeNodeTargets(node.next)
    for (const nextId of nextTargets) {
      if (!nodeIds.has(nextId)) {
        throw new Error(
          `Workflow graph '${graphName}': node '${nodeId}' routes to unknown node '${nextId}'`
        )
      }
    }

    for (const errorId of recoverTargets(node)) {
      if (!nodeIds.has(errorId)) {
        throw new Error(
          `Workflow graph '${graphName}': node '${nodeId}' recover targets unknown node '${errorId}'`
        )
      }
    }
  }
}

export function nodeDependencies(node: {
  input?: Record<string, unknown>
  forEach?: unknown
}): string[] {
  const deps = extractReferencedNodeIds(node.input)
  const source = forEachSource(node)
  if (source) deps.push(source.$ref)
  return [...new Set(deps)].filter((id) => !IGNORED_REFS.has(id))
}

export function areDependenciesSatisfied(
  node: { input?: Record<string, unknown>; forEach?: unknown },
  completedNodeIds: Set<string>
): boolean {
  return nodeDependencies(node).every((dep) => completedNodeIds.has(dep))
}

export const splitFailures = (
  rawFailed: string[],
  nodes: Record<string, any>,
  graphName: string
): { recovered: Set<string>; unrecovered: string[] } => {
  const logical = remapStepNamesToNodeIds(rawFailed, nodes, graphName)
  const recovered = new Set<string>()
  const unrecovered: string[] = []
  rawFailed.forEach((stepName, i) => {
    if (recoversFailure(nodes[logical[i]!])) recovered.add(stepName)
    else unrecovered.push(logical[i]!)
  })
  return { recovered, unrecovered }
}
