import type {
  PikkuWorkflowWire,
  WorkflowApprovalOptions,
} from '../dsl/workflow-dsl.types.js'
import { getWorkflowApprovalSchema } from '../workflow-approval-schemas.js'
import { WorkflowCancelledException } from '../workflow-errors.js'
import {
  Returned,
  allSettledOrThrow,
  isControlFlow,
} from '../workflow-control-flow.js'
import {
  evaluateExpression,
  validateExpression,
  type ExpressionScope,
} from './workflow-expression.js'

/**
 * Runs a DSL workflow from its compiled graph instead of its TypeScript body.
 * Every effect goes through the same workflow wire the body would have used,
 * so step memoisation, queued steps, child runs and suspension behave as they
 * always have; the graph only decides which wire calls happen, in what order,
 * with what values.
 */

type Node = Record<string, any>
type Nodes = Record<string, Node>

export type CompiledWorkflow = {
  name: string
  nodes?: Nodes
  entryNodeIds?: string[]
  context?: Record<string, { default?: unknown }>
}

const TREE_FIELDS = [
  'expr',
  'inputExpr',
  'stepNameExpr',
  'durationExpr',
  'outputExpr',
  'sourceExpr',
  'approversExpr',
  'expiryExpr',
  'messageExpr',
  'itemResultExpr',
  'approverScopeExpr',
  'everyExpr',
  'timeoutExpr',
  'withinExpr',
  'intervalExpr',
  'matchesExpr',
  'calledWithExpr',
  'timesExpr',
  'runIdExpr',
  'atLeastExpr',
  'atMostExpr',
  'referenceExpr',
  'taskExpr',
]

const validated = new WeakSet<object>()

const validateLambda = (tree: unknown): void => {
  if (
    !Array.isArray(tree) ||
    tree[0] !== 'lambda' ||
    !Array.isArray(tree[1]) ||
    !tree[1].every((p) => typeof p === 'string')
  ) {
    throw new Error('Workflow expression: a condition must be a lambda')
  }
  validateExpression(tree[2])
}

const validateGraph = (workflow: CompiledWorkflow): Nodes => {
  const nodes = workflow.nodes
  if (!nodes || !workflow.entryNodeIds?.length) {
    throw new Error(`Workflow '${workflow.name}' has no compiled graph`)
  }
  if (validated.has(nodes)) return nodes
  for (const node of Object.values(nodes)) {
    for (const field of TREE_FIELDS) {
      if (node[field] !== undefined) validateExpression(node[field])
    }
    for (const b of node.branches ?? []) validateExpression(b.conditionExpr)
    for (const a of node.after ?? []) validateExpression(a.expr)
    if (node.untilExpr !== undefined) validateLambda(node.untilExpr)
    if (node.predicateExpr !== undefined) validateLambda(node.predicateExpr)
  }
  validated.add(nodes)
  return nodes
}

const initialState = (workflow: CompiledWorkflow): Record<string, unknown> => {
  const state: Record<string, unknown> = {}
  for (const [name, v] of Object.entries(workflow.context ?? {})) {
    state[name] = structuredClone(v?.default)
  }
  return state
}

/** The scenario calls a compiled scenario makes, on the wire the scenario runtime decorates. */
type ScenarioCalls = {
  given: (...args: unknown[]) => Promise<unknown>
  when: (...args: unknown[]) => Promise<unknown>
  then: (...args: unknown[]) => Promise<unknown>
  expectEventually: (...args: unknown[]) => Promise<unknown>
  expectError: (...args: unknown[]) => Promise<unknown>
  expectService: (...args: unknown[]) => Promise<unknown>
  expectScore: (...args: unknown[]) => Promise<unknown>
  runScheduledTask: (name: string) => Promise<unknown>
  context: Record<string, unknown>
}

type VirtualUsers = Record<string, unknown>

const assign = (
  target: Record<string, unknown>,
  path: string[],
  value: unknown
) => {
  let cursor: Record<string, unknown> = target
  path.slice(0, -1).forEach((key, i) => {
    const next = cursor[key]
    // The body threw here: a path through a value that is not there is an error.
    if (next === null || next === undefined) {
      throw new TypeError(
        `Cannot set properties of ${next} (setting '${path[i + 1]}')`
      )
    }
    cursor = next as Record<string, unknown>
  })
  cursor[path[path.length - 1]!] = value
}

export const runCompiledWorkflow = async (
  workflow: CompiledWorkflow,
  data: unknown,
  wire: PikkuWorkflowWire,
  packageName: string | null = null,
  virtualUsers?: VirtualUsers
): Promise<unknown> => {
  const nodes = validateGraph(workflow)
  const state = initialState(workflow)
  const step: Record<string, unknown> = {}

  const scopeFor = (item: Record<string, unknown>): ExpressionScope => ({
    data,
    state,
    step,
    item,
    virtualUsers,
  })
  const ev = (tree: unknown, item: Record<string, unknown>) =>
    evaluateExpression(tree, scopeFor(item))
  const name = (node: Node, item: Record<string, unknown>, fallback: string) =>
    String(
      node.stepNameExpr !== undefined ? ev(node.stepNameExpr, item) : fallback
    )

  const scenario = wire as unknown as ScenarioCalls

  /** The options a scenario call carries: who runs it, and what the call itself takes. */
  const scenarioOptions = (
    node: Node,
    item: Record<string, unknown>,
    extra: Record<string, unknown> = {}
  ) => {
    const options: Record<string, unknown> = { ...extra }
    if (node.virtualUser) {
      const virtualUser = virtualUsers?.[node.virtualUser as string]
      // Run without it, the call would reach the app in-process and signed in
      // as nobody: the scenario would pass against a different program.
      if (!virtualUser) {
        throw new Error(
          `Scenario '${workflow.name}' runs '${name(node, item, node.stepName)}' as virtual user '${node.virtualUser}', which this run was not given. Run it with \`pikku scenario run <environment>\` and a virtual user of that name.`
        )
      }
      options.virtualUser = virtualUser
    }
    if (node.options?.retries !== undefined)
      options.retries = node.options.retries
    if (node.options?.retryDelay !== undefined)
      options.retryDelay = node.options.retryDelay
    if (node.options?.description !== undefined)
      options.description = node.options.description
    for (const [key, field] of [
      ['within', 'withinExpr'],
      ['interval', 'intervalExpr'],
      ['matches', 'matchesExpr'],
      ['calledWith', 'calledWithExpr'],
      ['times', 'timesExpr'],
      ['atLeast', 'atLeastExpr'],
      ['atMost', 'atMostExpr'],
      ['reference', 'referenceExpr'],
    ] as const) {
      if (node[field] !== undefined) options[key] = ev(node[field], item)
    }
    return options
  }

  const runRpc = async (node: Node, item: Record<string, unknown>) => {
    const input =
      node.inputExpr !== undefined ? ev(node.inputExpr, item) : undefined
    const stepName = name(node, item, node.stepName)
    if (node.scenarioStepPhase) {
      return scenario[node.scenarioStepPhase as 'given' | 'when' | 'then'](
        stepName,
        node.rpcName,
        input,
        scenarioOptions(node, item)
      )
    }
    if (node.expectEventually) {
      const [, params, body] = node.predicateExpr as [string, string[], unknown]
      return scenario.expectEventually(
        stepName,
        node.rpcName,
        input,
        (value: unknown) =>
          Boolean(ev(body, { ...item, [params[0] ?? '_']: value })),
        scenarioOptions(node, item)
      )
    }
    if (node.virtualUser || node.options?.description !== undefined) {
      return wire.do(stepName, node.rpcName, input, scenarioOptions(node, item))
    }
    const options = node.options
      ? { retries: node.options.retries, retryDelay: node.options.retryDelay }
      : undefined
    return wire.do(stepName, node.rpcName, input, options)
  }

  const chooseArm = (
    node: Node,
    item: Record<string, unknown>
  ): string | undefined => {
    if (node.flow === 'branch') {
      for (const b of node.branches ?? []) {
        if (ev(b.conditionExpr, item)) return b.entry
      }
      return node.elseEntry
    }
    const value = ev(node.expr, item)
    const hit = (node.cases ?? []).find((c: Node) => c.value === value)
    return hit ? hit.entry : node.defaultEntry
  }

  const runChain = async (
    start: string | undefined,
    item: Record<string, unknown>
  ): Promise<void> => {
    let id = start
    while (id) {
      const node = nodes[id]
      if (!node)
        throw new Error(`Workflow '${workflow.name}': unknown node '${id}'`)
      id = await runNode(node, item)
    }
  }

  const runNode = async (
    node: Node,
    item: Record<string, unknown>
  ): Promise<string | undefined> => {
    if (node.rpcName) {
      const result = await runRpc(node, item)
      if (node.outputVar) step[node.outputVar] = result
      if (node.returns) throw new Returned(result)
      return node.next
    }
    switch (node.flow) {
      case 'set':
        state[node.variable] =
          node.expr !== undefined
            ? ev(node.expr, item)
            : structuredClone(node.value)
        return node.next
      case 'expectError': {
        const result = await scenario.expectError(
          name(node, item, node.stepName),
          node.targetRpc,
          node.inputExpr !== undefined ? ev(node.inputExpr, item) : undefined,
          scenarioOptions(node, item)
        )
        if (node.outputVar) step[node.outputVar] = result
        return node.next
      }
      case 'expectService':
        await scenario.expectService(
          name(node, item, node.stepName),
          node.serviceMethod,
          scenarioOptions(node, item)
        )
        return node.next
      case 'expectScore': {
        const result = await scenario.expectScore(
          name(node, item, node.stepName),
          ev(node.runIdExpr, item),
          node.scorer,
          scenarioOptions(node, item)
        )
        if (node.outputVar) step[node.outputVar] = result
        return node.next
      }
      case 'runScheduledTask':
        await scenario.runScheduledTask(ev(node.taskExpr, item) as string)
        return node.next
      case 'scenarioContext':
        assign(scenario.context, node.path as string[], ev(node.expr, item))
        return node.next
      case 'filter':
      case 'arrayPredicate':
        step[node.outputVar] = ev(node.expr, item)
        return node.next
      case 'branch':
      case 'switch':
        return chooseArm(node, item) ?? node.next
      case 'fanout':
        await runFanout(node, item)
        return node.next
      case 'parallel': {
        const results = await allSettledOrThrow(
          (node.children as string[]).map((childId) =>
            runRpc(nodes[childId]!, item).then((r) => {
              const child = nodes[childId]!
              if (child.outputVar) step[child.outputVar] = r
              return r
            })
          )
        )
        if (node.outputVar) step[node.outputVar] = results
        return node.next
      }
      case 'sleep': {
        const duration =
          node.durationExpr !== undefined
            ? ev(node.durationExpr, item)
            : node.duration
        await wire.sleep(name(node, item, node.stepName), duration as string)
        return node.next
      }
      case 'suspend':
        await wire.suspend(name(node, item, node.reason))
        return node.next
      case 'milestone':
        await wire.milestone(name(node, item, node.reason))
        return node.next
      case 'approval': {
        const schema = getWorkflowApprovalSchema(node.schemaKey, packageName)
        if (!schema) {
          throw new Error(
            `Workflow '${workflow.name}': approval schema '${node.schemaKey}' is not registered`
          )
        }
        const optional = (field: string) =>
          node[field] !== undefined ? ev(node[field], item) : undefined
        const options: WorkflowApprovalOptions = {
          schema,
          approvers: optional(
            'approversExpr'
          ) as WorkflowApprovalOptions['approvers'],
          approverScope: optional('approverScopeExpr') as string | undefined,
          expiry: (optional('expiryExpr') ??
            node.expiry) as WorkflowApprovalOptions['expiry'],
        }
        for (const key of Object.keys(options) as Array<
          keyof WorkflowApprovalOptions
        >) {
          if (options[key] === undefined) delete options[key]
        }
        const result = await wire.approval(
          name(node, item, node.reason),
          options
        )
        if (node.outputVar) step[node.outputVar] = result
        return node.next
      }
      case 'waitFor': {
        const [, params, body] = node.untilExpr as [string, string[], unknown]
        const result = await wire.waitFor(name(node, item, node.stepName), {
          check: node.checkRpc,
          input:
            node.inputExpr !== undefined ? ev(node.inputExpr, item) : undefined,
          until: (value: unknown) =>
            Boolean(ev(body, { ...item, [params[0] ?? '_']: value })),
          every: ev(node.everyExpr, item) as string | number,
          timeout: ev(node.timeoutExpr, item) as string | number,
        })
        if (node.outputVar) step[node.outputVar] = result
        return node.next
      }
      case 'try': {
        try {
          await runChain(node.tryEntry, item)
        } catch (error) {
          if (isControlFlow(error)) throw error
          const caught = error as {
            name?: string
            message?: string
            code?: string
            status?: number
          }
          const inner = node.errorVar
            ? {
                ...item,
                [node.errorVar]: {
                  name: caught?.name,
                  message: caught?.message,
                  code: caught?.code,
                  status: caught?.status,
                },
              }
            : item
          await runChain(node.catchEntry, inner)
        }
        return node.next
      }
      case 'return':
        throw new Returned(
          node.outputExpr !== undefined ? ev(node.outputExpr, item) : undefined
        )
      case 'cancel':
        throw new WorkflowCancelledException(wire.runId, node.reason)
      case 'fail': {
        const message =
          node.messageExpr !== undefined
            ? String(ev(node.messageExpr, item))
            : undefined
        const error = new Error(message)
        if (node.errorName) error.name = node.errorName
        throw error
      }
    }
    throw new Error(
      `Workflow '${workflow.name}': node '${node.nodeId}' has no runtime meaning (${node.flow})`
    )
  }

  const runFanout = async (node: Node, outer: Record<string, unknown>) => {
    const source = ev(node.sourceExpr, outer)
    if (!Array.isArray(source)) {
      throw new TypeError(
        `Workflow '${workflow.name}': loop '${node.nodeId}' needs an array, got ${typeof source}`
      )
    }
    const itemScope = (value: unknown, index: number) => {
      const inner = { ...outer, [node.itemVar]: value }
      if (node.indexVar) inner[node.indexVar] = index
      return inner
    }
    if (node.mode === 'sequential') {
      for (let i = 0; i < source.length; i++) {
        await runChain(node.childEntry, itemScope(source[i], i))
      }
      return
    }
    const stepFor = (inner: Record<string, unknown>): Node | undefined => {
      const body = nodes[node.childEntry]
      const chosen =
        body?.flow === 'branch' || body?.flow === 'switch'
          ? nodes[chooseArm(body, inner) ?? '']
          : body
      if (chosen && !chosen.rpcName) {
        throw new Error(
          `Workflow '${workflow.name}': parallel loop '${node.nodeId}' must run one step per item`
        )
      }
      return chosen
    }
    const results = await allSettledOrThrow(
      source.map((value, i) => {
        const inner = itemScope(value, i)
        const chosen = stepFor(inner)
        return chosen ? runRpc(chosen, inner) : undefined
      })
    )
    const perItem = results.map((result, i) => {
      const inner = itemScope(source[i], i)
      if (node.resultVar) step[node.resultVar] = result
      for (const set of node.after ?? [])
        state[set.variable] = ev(set.expr, inner)
      return node.itemResultExpr !== undefined
        ? ev(node.itemResultExpr, inner)
        : result
    })
    if (node.outputVar) step[node.outputVar] = perItem
  }

  try {
    await runChain(workflow.entryNodeIds![0], {})
    return undefined
  } catch (e) {
    if (e instanceof Returned) return e.value
    throw e
  }
}
