import type {
  PikkuWorkflowWire,
  WorkflowApprovalOptions,
  WorkflowStepOptions,
} from '../dsl/workflow-dsl.types.js'
import { getWireExtension } from '../workflow-wire-extension.js'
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

const rpcOptions = (node: Node): WorkflowStepOptions | undefined => {
  if (!node.options && node.compensate !== false) return undefined
  const { retries, retryDelay } = node.options ?? {}
  const options: WorkflowStepOptions = {}
  if (retries !== undefined) options.retries = retries
  if (retryDelay !== undefined) options.retryDelay = retryDelay
  if (node.compensate === false) options.compensate = false
  return options
}

export type CompiledWorkflow = {
  name: string
  /** The wire methods the graph calls, as its compiler recorded them. */
  wireMethods?: string[]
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
]

/** What every run's wire carries, extension or not: `workflow.runId` and `workflow.name`. */
const WIRE_READABLE = ['runId', 'name']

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

/**
 * A `wireCall` node calls a method the run's wire extension provides. Its
 * arguments are expression trees; one may be a lambda (a predicate the method
 * calls back), which is an expression too and never code.
 */
const validateWireCall = (workflow: CompiledWorkflow, node: Node): void => {
  if (
    typeof node.method !== 'string' ||
    FORBIDDEN_METHODS.has(node.method) ||
    !workflow.wireMethods?.includes(node.method)
  ) {
    throw new Error(
      `Workflow '${workflow.name}' calls the wire method '${String(node.method)}', which it does not declare among its wire methods`
    )
  }
  for (const arg of node.args ?? []) {
    if (Array.isArray(arg) && arg[0] === 'lambda') validateLambda(arg)
    else validateExpression(arg)
  }
  if (node.options !== undefined) validateExpression(node.options)
}

/** Every node kind the interpreter runs: a graph with another is not one it can run. */
export const INTERPRETER_FLOWS = new Set([
  'set',
  'filter',
  'arrayPredicate',
  'branch',
  'switch',
  'fanout',
  'parallel',
  'sleep',
  'suspend',
  'milestone',
  'approval',
  'waitFor',
  'try',
  'return',
  'cancel',
  'fail',
  'wireCall',
])

const FORBIDDEN_METHODS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * The value a catch binds: an Error, as the body's `catch (e)` sees it, so
 * `String(e)` reads `Name: message`. Only what the error carries is readable;
 * a thrown non-object is bound as it is.
 */
const caughtValue = (error: unknown): unknown => {
  if (typeof error !== 'object' || error === null) return error
  const from = error as {
    name?: string
    message?: string
    code?: string
    status?: number
  }
  const caught: Error & { code?: string; status?: number } = new Error(
    from.message
  )
  Object.defineProperty(caught, 'name', {
    value: from.name ?? 'Error',
    enumerable: false,
    configurable: true,
    writable: true,
  })
  if (from.code !== undefined) caught.code = from.code
  if (from.status !== undefined) caught.status = from.status
  return caught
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
    if (node.flow === 'cancel' && node.cancelArgs !== undefined) {
      if (!Array.isArray(node.cancelArgs) || node.cancelArgs.length > 2) {
        throw new Error('Invalid workflow cancellation arguments')
      }
      for (const arg of node.cancelArgs) validateExpression(arg)
    }
    for (const b of node.branches ?? []) validateExpression(b.conditionExpr)
    for (const a of node.after ?? []) validateExpression(a.expr)
    if (node.untilExpr !== undefined) validateLambda(node.untilExpr)
    if (node.flow === 'wireCall') validateWireCall(workflow, node)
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

export const runCompiledWorkflow = async (
  workflow: CompiledWorkflow,
  data: unknown,
  wire: PikkuWorkflowWire,
  packageName: string | null = null
): Promise<unknown> => {
  const nodes = validateGraph(workflow)
  const state = initialState(workflow)
  const step: Record<string, unknown> = {}

  /**
   * Where a step's result goes is the node's own say: `outputState` names a
   * workflow variable, `outputVar` a step result. A graph that names neither
   * keeps nothing.
   */
  const bind = (node: Node, value: unknown): void => {
    if (node.outputState !== undefined) state[node.outputState] = value
    else if (node.outputVar) step[node.outputVar] = value
  }

  const wireReadable = [
    ...WIRE_READABLE,
    ...(getWireExtension(wire)?.readable ?? []),
  ]
  const scopeFor = (item: Record<string, unknown>): ExpressionScope => ({
    data,
    state,
    step,
    item,
    wire,
    wireReadable,
  })
  const ev = (tree: unknown, item: Record<string, unknown>) =>
    evaluateExpression(tree, scopeFor(item))
  const name = (node: Node, item: Record<string, unknown>, fallback: string) =>
    String(
      node.stepNameExpr !== undefined ? ev(node.stepNameExpr, item) : fallback
    )

  /** The run's wire extension adds methods to the wire; a graph may call them by name. */
  const callWire = async (node: Node, item: Record<string, unknown>) => {
    // Three gates: the graph declared the method (validateGraph), the run's
    // extension declared it, and the wire holds it as its own function.
    const method = Object.prototype.hasOwnProperty.call(wire, node.method)
      ? (wire as unknown as Record<string, unknown>)[node.method]
      : undefined
    if (
      !getWireExtension(wire)?.methods.includes(node.method) ||
      typeof method !== 'function'
    ) {
      throw new Error(
        `Workflow '${workflow.name}' calls the wire method '${node.method}'${node.stepName ? ` at step '${node.stepName}'` : ''}, which this run's wire does not have`
      )
    }
    const args = (node.args ?? []).map((arg: unknown) => ev(arg, item))
    if (node.options !== undefined) args.push(ev(node.options, item))
    return method.apply(wire, args)
  }

  const runRpc = async (node: Node, item: Record<string, unknown>) => {
    if (node.flow === 'wireCall') return callWire(node, item)
    const input =
      node.inputExpr !== undefined ? ev(node.inputExpr, item) : undefined
    return wire.do(
      name(node, item, node.stepName),
      node.rpcName,
      input,
      rpcOptions(node)
    )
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
    if (node.rpcName || node.flow === 'wireCall') {
      const result = await runRpc(node, item)
      bind(node, result)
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
              bind(child, r)
              return r
            })
          )
        )
        bind(node, results)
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
        bind(node, result)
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
        bind(node, result)
        return node.next
      }
      case 'try': {
        try {
          await runChain(node.tryEntry, item)
        } catch (error) {
          if (isControlFlow(error)) throw error
          const inner = node.errorVar
            ? { ...item, [node.errorVar]: caughtValue(error) }
            : item
          await runChain(node.catchEntry, inner)
        }
        return node.next
      }
      case 'return':
        throw new Returned(
          node.outputExpr !== undefined ? ev(node.outputExpr, item) : undefined
        )
      case 'cancel': {
        const [runId, reason] = node.cancelArgs
          ? node.cancelArgs.map((arg: unknown) => ev(arg, item))
          : [wire.runId, node.reason]
        throw new WorkflowCancelledException(runId, reason)
      }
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
      if (chosen && !chosen.rpcName && chosen.flow !== 'wireCall') {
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
    bind(node, perItem)
  }

  try {
    await runChain(workflow.entryNodeIds![0], {})
    return undefined
  } catch (e) {
    if (e instanceof Returned) return e.value
    throw e
  }
}
