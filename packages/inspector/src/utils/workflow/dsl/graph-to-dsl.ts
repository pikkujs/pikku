import type { SerializedWorkflowGraph } from '../graph/workflow-graph.types.js'
import {
  isIdentifier,
  printAssocAssignment,
  printExpression,
  printJsonValue,
  printLambda,
  printPropertyKey,
  printPropertyPath,
  quoteString,
  UnprintableExpressionError,
} from './print-workflow-expression.js'

/** The graph cannot be written as a `pikkuWorkflowFunc` body. */
export class GraphToDslError extends Error {
  constructor(
    message: string,
    readonly nodeId?: string
  ) {
    super(nodeId === undefined ? message : `node '${nodeId}': ${message}`)
    this.name = 'GraphToDslError'
  }
}

/**
 * The graph is valid but is not the shape a DSL workflow compiles to (a join,
 * a back-edge, a second entry, an arm that ends the run early, a node nothing
 * reaches). A caller that can fall back to the graph form does so on this.
 */
export class GraphNotStructuredError extends GraphToDslError {
  constructor(message: string, nodeId?: string) {
    super(message, nodeId)
    this.name = 'GraphNotStructuredError'
  }
}

export interface GraphToDslOptions {
  /** Module the workflow wrapper and `WorkflowCancelledException` import from. */
  pikkuImportPath?: string
  /**
   * Module specifier for the approval schema `{ key: 'src/schemas#Decision' }`
   * names. The default is `./<file part of the key>.js`.
   */
  schemaImportPath?: (schema: {
    key: string
    file: string
    name: string
  }) => string
  /**
   * Module specifier an error class thrown by a `fail` node imports from;
   * return undefined for a global such as `Error`.
   */
  errorImportPath?: (errorName: string) => string | undefined
}

type Node = Record<string, any>

const TERMINAL_FLOWS = new Set(['return', 'fail', 'cancel'])

const WIRE_CALLS = new Set([
  'do',
  'given',
  'when',
  'then',
  'expectEventually',
  'expectError',
  'expectService',
  'expectScore',
  'runScheduledTask',
  'setContext',
])

const SUPPORTED_FLOWS = new Set([
  'branch',
  'switch',
  'try',
  'parallel',
  'fanout',
  'sleep',
  'waitFor',
  'approval',
  'suspend',
  'milestone',
  'set',
  'filter',
  'arrayPredicate',
  'return',
  'fail',
  'cancel',
  'wireCall',
])

type Kind = 'state' | 'step' | 'item'

/** Names the generated source itself relies on; a workflow variable of one would shadow it. */
const SHADOWED = new Set([
  'workflow',
  'scenario',
  'virtualUsers',
  'Promise',
  'pikkuWorkflowFunc',
  'pikkuScenario',
  'WorkflowCancelledException',
  'Error',
  'String',
  'Number',
  'Boolean',
  'Object',
  'Math',
  'JSON',
])

interface Scope {
  id: number
  kinds: Map<string, Kind>
}

const isExprTree = (v: unknown): v is unknown[] => Array.isArray(v)

const isLiteralTree = (tree: unknown): boolean => {
  if (!Array.isArray(tree)) return true
  const [op, ...rest] = tree
  if (op === 'arr')
    return rest.every((el) =>
      Array.isArray(el) && el[0] === '...' ? false : isLiteralTree(el)
    )
  if (op === 'obj')
    return rest.every(
      (entry) =>
        Array.isArray(entry) && entry[0] !== '...' && isLiteralTree(entry[1])
    )
  return false
}

const has = (node: Node, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(node, key) && node[key] !== undefined

interface WalkResult {
  lines: string[]
  /** The chain ended in a statement control cannot leave through. */
  terminal: boolean
}

class Emitter {
  private readonly nodes: Record<string, Node>
  private visited = new Set<string>()
  private scopes: Scope[] = []
  private nextScopeId = 0
  private scopeParents = new Map<number, number | undefined>()
  private noDeclarationScopes = new Set<number>()
  private defScopes = new Map<string, Set<number>>()
  private useScopes = new Map<string, Set<number>>()
  private hoistAt = new Map<number, string[]>()
  private readonly dataName: string
  private schemaImports = new Map<
    string,
    { local: string; module: string; name: string }
  >()
  private errorImports = new Map<string, string>()
  private usesCancel = false
  private usesWorkflow = false

  constructor(
    private readonly graph: SerializedWorkflowGraph,
    private readonly options: GraphToDslOptions
  ) {
    this.nodes = graph.nodes as Record<string, Node>
    this.dataName = this.pickDataName()
  }

  private takenNames = new Set<string>()
  private moduleConstants: string[] = []

  private pickDataName(): string {
    const taken = this.takenNames
    for (const name of Object.keys(this.graph.context ?? {})) taken.add(name)
    const take = (v: unknown) => {
      if (typeof v === 'string') taken.add(v)
    }
    const visit = (tree: unknown) => {
      if (!Array.isArray(tree)) return
      if (tree[0] === 'lambda' && Array.isArray(tree[1])) tree[1].forEach(take)
      if (
        (tree[0] === 'state' || tree[0] === 'step' || tree[0] === 'item') &&
        typeof tree[1] === 'string'
      )
        taken.add(tree[1])
      tree.forEach(visit)
    }
    for (const node of Object.values(this.nodes)) {
      take(node.outputVar)
      take(node.outputState)
      take(node.variable)
      take(node.itemVar)
      take(node.indexVar)
      take(node.errorVar)
      take(node.resultVar)
      for (const value of Object.values(node)) visit(value)
    }
    for (const candidate of ['data', 'input', 'payload', 'args']) {
      if (!taken.has(candidate)) return candidate
    }
    let n = 0
    while (taken.has(`data${n}`)) n++
    return `data${n}`
  }

  private checkRefs(tree: unknown, params: ReadonlySet<string> = new Set()) {
    if (!Array.isArray(tree)) return
    if (tree[0] === 'lambda' && Array.isArray(tree[1])) {
      this.checkRefs(tree[2], new Set([...params, ...(tree[1] as string[])]))
      return
    }
    if (
      (tree[0] === 'state' || tree[0] === 'step' || tree[0] === 'item') &&
      typeof tree[1] === 'string'
    ) {
      const bound = params.has(tree[1]) ? 'item' : this.kindOf(tree[1])
      if (bound !== undefined && bound !== tree[0]) {
        throw new GraphToDslError(
          `'${tree[1]}' is read as a ${tree[0]} but bound as a ${bound}, and both print as '${tree[1]}'`
        )
      }
    }
    for (const part of tree) this.checkRefs(part, params)
  }

  private printOptions() {
    return {
      dataName: this.dataName,
      wireNames: this.graph.source === 'scenario' ? ['virtualUsers'] : [],
      wireObject: this.graph.source === 'scenario' ? 'scenario' : 'workflow',
    }
  }

  private trackUses(tree: unknown): void {
    if (!Array.isArray(tree)) return
    if (
      (tree[0] === 'state' || tree[0] === 'step') &&
      typeof tree[1] === 'string'
    ) {
      this.use(tree[1])
    }
    for (const part of tree) this.trackUses(part)
  }

  private expr(tree: unknown, minPrec = 0): string {
    this.checkRefs(tree)
    this.trackUses(tree)
    try {
      return printExpression(tree, this.printOptions(), minPrec)
    } catch (e) {
      if (e instanceof UnprintableExpressionError)
        throw new GraphToDslError(e.message)
      throw e
    }
  }

  private lambda(tree: unknown): string {
    this.checkRefs(tree)
    this.trackUses(tree)
    try {
      return printLambda(tree, this.printOptions())
    } catch (e) {
      if (e instanceof UnprintableExpressionError)
        throw new GraphToDslError(e.message)
      throw e
    }
  }

  private kindOf(name: string): Kind | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const kind = this.scopes[i]!.kinds.get(name)
      if (kind) return kind
    }
    return undefined
  }

  private isDeclared(name: string): boolean {
    return this.kindOf(name) !== undefined
  }

  /**
   * A name the compiler first knows as a workflow variable becomes a step
   * result once a step is assigned to it, and every read after that is a step
   * read; the reverse, or a read of the other kind, prints the same name for a
   * different value.
   */
  private requireKind(name: string, kind: Kind): void {
    const bound = this.kindOf(name)
    if (bound === undefined || bound === kind) return
    if (bound === 'state' && kind === 'step') {
      for (let i = this.scopes.length - 1; i >= 0; i--) {
        if (this.scopes[i]!.kinds.has(name)) {
          this.scopes[i]!.kinds.set(name, 'step')
          return
        }
      }
    }
    throw new GraphToDslError(
      `'${name}' is used as a ${kind} and bound as a ${bound} in one scope, and both print as '${name}'`
    )
  }

  private defKinds = new Map<string, Kind>()

  private currentScope(): Scope {
    return this.scopes[this.scopes.length - 1]!
  }

  /** Names read before the statement that first assigns them: a value a loop carries from one pass to the next. */
  private useBeforeDef = new Set<string>()

  private declare(name: string, kind: Kind): void {
    this.requireKind(name, kind)
    if (!this.defScopes.has(name) && this.useScopes.has(name))
      this.useBeforeDef.add(name)
    const scope = this.currentScope()
    scope.kinds.set(name, kind)
    if (!this.defKinds.has(name)) this.defKinds.set(name, kind)
    this.record(this.defScopes, name, scope.id)
  }

  private bindItem(name: string): void {
    this.currentScope().kinds.set(name, 'item')
  }

  private assign(name: string, kind: Kind): void {
    this.requireKind(name, kind)
    this.reassigned.add(name)
    this.use(name)
  }

  private use(name: string): void {
    this.record(this.useScopes, name, this.currentScope().id)
  }

  private record(into: Map<string, Set<number>>, name: string, id: number) {
    const set = into.get(name) ?? new Set<number>()
    set.add(id)
    into.set(name, set)
  }

  private pushScope(noDeclaration = false): Scope {
    const id = this.nextScopeId++
    const parent = this.scopes.length > 0 ? this.currentScope().id : undefined
    this.scopeParents.set(id, parent)
    if (noDeclaration) this.noDeclarationScopes.add(id)
    const scope: Scope = { id, kinds: new Map() }
    this.scopes.push(scope)
    for (const name of this.hoistAt.get(id) ?? [])
      scope.kinds.set(name, this.defKinds.get(name) ?? 'state')
    return scope
  }

  private hoistLines(scope: Scope, ind: number): string[] {
    return (this.hoistAt.get(scope.id) ?? []).map(
      (name) => `${this.pad(ind)}let ${name}`
    )
  }

  private withinScope(scope: number, ancestor: number): boolean {
    for (
      let at: number | undefined = scope;
      at !== undefined;
      at = this.scopeParents.get(at)
    ) {
      if (at === ancestor) return true
    }
    return false
  }

  private commonAncestor(ids: number[]): number {
    const chain = (id: number) => {
      const out: number[] = []
      for (
        let at: number | undefined = id;
        at !== undefined;
        at = this.scopeParents.get(at)
      )
        out.unshift(at)
      return out
    }
    const chains = ids.map(chain)
    let common = chains[0]![0]!
    for (
      let i = 0;
      chains.every((c) => c[i] !== undefined && c[i] === chains[0]![i]);
      i++
    ) {
      common = chains[0]![i]!
    }
    while (this.noDeclarationScopes.has(common))
      common = this.scopeParents.get(common)!
    return common
  }

  /** The names a variable declared in a scope cannot stay local to. */
  private computeHoists(): Map<number, string[]> {
    const hoists = new Map<number, string[]>()
    const context = new Set(Object.keys(this.graph.context ?? {}))
    for (const [name, defs] of this.defScopes) {
      if (context.has(name)) continue
      const uses = this.useScopes.get(name) ?? new Set<number>()
      const clauseParents = [...defs]
        .filter((d) => this.noDeclarationScopes.has(d))
        .map((d) => this.scopeParents.get(d))
      const inNoDeclaration = new Set(clauseParents).size < clauseParents.length
      const escapes = [...uses].some(
        (u) => ![...defs].some((d) => this.withinScope(u, d))
      )
      const carried = this.useBeforeDef.has(name)
      // One workflow variable written in more than one block is one `let`
      // above them, or each block would declare a variable of its own.
      const shared = defs.size > 1 && this.defKinds.get(name) === 'state'
      if (!inNoDeclaration && !escapes && !carried && !shared) continue
      let at = this.commonAncestor([...defs, ...uses])
      // A value carried into a loop body is declared outside the loop, or each
      // pass would start from undefined.
      if (carried) at = this.scopeParents.get(at) ?? at
      hoists.set(at, [...(hoists.get(at) ?? []), name])
    }
    return hoists
  }

  private reassigned = new Set<string>()

  private keywordFor(name: string): 'const' | 'let' {
    return this.reassigned.has(name) ? 'let' : 'const'
  }

  emit(): string {
    this.hoistAt = new Map()
    this.emitPass()
    this.hoistAt = this.computeHoists()
    return this.emitPass()
  }

  private emitPass(): string {
    this.visited = new Set()
    this.scopes = []
    this.nextScopeId = 0
    this.scopeParents = new Map()
    this.noDeclarationScopes = new Set()
    this.defScopes = new Map()
    this.useScopes = new Map()
    this.useBeforeDef = new Set()
    this.schemaImports = new Map()
    this.errorImports = new Map()
    this.usesCancel = false
    this.usesWorkflow = false
    this.takenNames = new Set()
    this.pickDataName()
    this.moduleConstants = []
    const root = this.pushScope()
    for (const name of this.takenNames) {
      if (SHADOWED.has(name)) {
        throw new GraphToDslError(
          `'${name}' is a name the generated source uses, so a workflow variable of that name would shadow it`
        )
      }
    }
    for (const name of Object.keys(this.graph.context ?? {}))
      root.kinds.set(name, 'state')
    const graph = this.graph
    if (graph.entryNodeIds.length > 1) {
      throw new GraphNotStructuredError(
        `the graph has ${graph.entryNodeIds.length} entry nodes`
      )
    }
    const body: string[] = []
    for (const [name, variable] of Object.entries(graph.context ?? {})) {
      if (!isIdentifier(name)) {
        throw new GraphToDslError(
          `context variable '${name}' is not an identifier`
        )
      }
      const { type, default: def } = variable as {
        type?: string
        default?: unknown
      }
      if (def === undefined) {
        body.push(`${this.pad(2)}let ${name}`)
      } else if (
        type === 'object' &&
        ['string', 'number', 'boolean'].includes(typeof def)
      ) {
        // A scalar default typed 'object' came from a variable declared `any`.
        body.push(`${this.pad(2)}let ${name}: any = ${this.printLiteral(def)}`)
      } else {
        body.push(`${this.pad(2)}let ${name} = ${this.printLiteral(def)}`)
      }
    }
    body.push(...this.hoistLines(root, 2))
    const entry = graph.entryNodeIds[0]
    const walked = this.walk(entry, undefined, 2, 0)
    body.push(...walked.lines)
    for (const id of Object.keys(this.nodes)) {
      if (!this.visited.has(id)) {
        throw new GraphNotStructuredError(
          'no path from the entry node reaches it',
          id
        )
      }
    }

    const config: string[] = []
    const addConfig = (key: string, value: unknown) => {
      if (value !== undefined)
        config.push(`  ${key}: ${printJsonValue(value)},`)
    }
    addConfig('title', graph.title)
    addConfig('description', graph.description)
    addConfig('tags', graph.tags)
    addConfig('expose', graph.expose)
    addConfig('auth', graph.auth)
    addConfig('queue', graph.queue)
    addConfig('skip', graph.skip)

    const out: string[] = []
    const scenario = graph.source === 'scenario'
    const wrapper = scenario ? 'pikkuScenario' : 'pikkuWorkflowFunc'
    const pikkuImport =
      this.options.pikkuImportPath ??
      (scenario
        ? '#pikku/scenarios'
        : '#pikku/workflow/pikku-workflow-types.gen.js')
    const names = [wrapper]
    if (this.usesCancel) names.push('WorkflowCancelledException')
    out.push(`import { ${names.join(', ')} } from ${quoteString(pikkuImport)}`)
    for (const { local, module, name } of this.schemaImports.values()) {
      out.push(
        `import { ${local === name ? name : `${name} as ${local}`} } from ${quoteString(module)}`
      )
    }
    const byModule = new Map<string, string[]>()
    for (const [errorName, module] of this.errorImports) {
      byModule.set(module, [...(byModule.get(module) ?? []), errorName])
    }
    for (const [module, errorNames] of byModule) {
      out.push(
        `import { ${errorNames.join(', ')} } from ${quoteString(module)}`
      )
    }
    out.push('')
    if (this.moduleConstants.length > 0) {
      out.push(...this.moduleConstants, '')
    }
    if (!isIdentifier(graph.name)) {
      throw new GraphToDslError(
        `the workflow name '${graph.name}' is not an identifier`
      )
    }
    out.push(`export const ${graph.name} = ${wrapper}<any, any>({`)
    out.push(...config)
    const wire = scenario
      ? ['scenario', 'virtualUsers', ...(this.usesWorkflow ? ['workflow'] : [])]
      : ['workflow']
    out.push(
      `  func: async ({}, ${this.dataName}, { ${wire.join(', ')} }) => {`
    )
    out.push(...body)
    out.push('  },')
    out.push('})')
    out.push('')
    return out.join('\n')
  }

  private printLiteral(value: unknown): string {
    try {
      return printJsonValue(value)
    } catch (e) {
      if (e instanceof UnprintableExpressionError)
        throw new GraphToDslError(e.message)
      throw e
    }
  }

  /** A statement list in its own scope. */
  private block(
    start: string | undefined,
    stop: string | undefined,
    ind: number,
    depth: number,
    noDeclaration = false,
    items: string[] = []
  ): WalkResult {
    const scope = this.pushScope(noDeclaration)
    try {
      for (const item of items) this.bindItem(item)
      const walked = this.walk(start, stop, ind, depth)
      return {
        ...walked,
        lines: [...this.hoistLines(scope, ind), ...walked.lines],
      }
    } finally {
      this.scopes.pop()
    }
  }

  private walk(
    start: string | undefined,
    stop: string | undefined,
    ind: number,
    depth: number
  ): WalkResult {
    const lines: string[] = []
    let terminal = false
    let cur = start
    while (cur !== undefined && cur !== stop) {
      if (this.visited.has(cur)) {
        throw new GraphNotStructuredError('reached by more than one path', cur)
      }
      const node = this.nodes[cur]
      if (!node) {
        throw new GraphNotStructuredError(
          'a link points at a node that does not exist',
          cur
        )
      }
      this.visited.add(cur)
      const nodeId = cur
      try {
        lines.push(...this.emitNode(node, ind, depth))
      } catch (e) {
        if (e instanceof GraphToDslError && e.nodeId === undefined) {
          throw e instanceof GraphNotStructuredError
            ? new GraphNotStructuredError(e.message, nodeId)
            : new GraphToDslError(e.message, nodeId)
        }
        throw e
      }
      terminal = TERMINAL_FLOWS.has(node.flow) || node.returns === true
      const next = node.next
      if (node.returns === true && next !== undefined && next !== stop) {
        throw new GraphNotStructuredError(
          'it returns, and a step follows it that could never run',
          cur
        )
      }
      if (next !== undefined && typeof next !== 'string') {
        throw new GraphNotStructuredError(
          'its next is not a single node id (a conditional or parallel edge)',
          cur
        )
      }
      if (TERMINAL_FLOWS.has(node.flow)) {
        if (next !== undefined) {
          throw new GraphNotStructuredError('a terminal node has a next', cur)
        }
        break
      }
      if (next === undefined && stop !== undefined) {
        throw new GraphNotStructuredError(
          'ends its chain before the continuation the enclosing construct returns to',
          cur
        )
      }
      cur = next
    }
    return { lines, terminal }
  }

  private pad(ind: number): string {
    return '  '.repeat(ind)
  }

  private emitNode(node: Node, ind: number, depth: number): string[] {
    const flow: string | undefined = node.flow
    if (flow === undefined) {
      if (typeof node.rpcName !== 'string') {
        throw new GraphToDslError('a function node needs an rpcName')
      }
      return [
        this.statement(
          ind,
          this.bind(node, this.rpcCall(node), node.returns === true)
        ),
      ]
    }
    if (flow === 'wireCall' && this.graph.source !== 'scenario') {
      throw new GraphToDslError('a wireCall belongs to a scenario')
    }
    if (!SUPPORTED_FLOWS.has(flow)) {
      throw new GraphToDslError(`the '${flow}' flow has no DSL construct`)
    }
    switch (flow) {
      case 'branch':
        return this.branch(node, ind, depth)
      case 'switch':
        return this.switchStatement(node, ind, depth)
      case 'try':
        return this.tryStatement(node, ind, depth)
      case 'parallel':
        return this.parallel(node, ind)
      case 'fanout':
        return this.fanout(node, ind, depth)
      case 'sleep':
        return [this.statement(ind, `await ${this.sleepCall(node)}`)]
      case 'waitFor':
        return [
          this.statement(ind, this.bind(node, this.waitForCall(node), false)),
        ]
      case 'approval':
        return [
          this.statement(ind, this.bind(node, this.approvalCall(node), false)),
        ]
      case 'suspend':
        return [
          this.statement(
            ind,
            this.usedWorkflow(
              `await workflow.suspend(${this.nameArg(node, node.reason)})`
            )
          ),
        ]
      case 'milestone':
        return [
          this.statement(
            ind,
            this.usedWorkflow(
              `await workflow.milestone(${this.nameArg(node, node.reason)})`
            )
          ),
        ]
      case 'set':
        return this.setStatement(node, ind, depth)
      case 'filter':
      case 'arrayPredicate':
        return this.derived(node, ind)
      case 'return':
        return [
          this.statement(ind, `return ${this.requireExpr(node, 'outputExpr')}`),
        ]
      case 'fail':
        return [this.statement(ind, this.failStatement(node))]
      case 'cancel':
        return [this.statement(ind, this.cancelStatement(node))]
      case 'wireCall':
        return [this.wireCallStatement(node, ind)]
    }
    throw new GraphToDslError(`the '${flow}' flow has no DSL construct`)
  }

  private usedWorkflow(text: string): string {
    this.usesWorkflow = true
    return text
  }

  private wireCallStatement(node: Node, ind: number): string {
    const method = node.method
    if (typeof method !== 'string' || !WIRE_CALLS.has(method)) {
      throw new GraphToDslError(
        `the wire method '${String(method)}' is not a scenario call`
      )
    }
    const args: unknown[] = Array.isArray(node.args) ? node.args : []
    if (method === 'setContext') {
      const [path, value] = args
      if (
        !isExprTree(path) ||
        path[0] !== 'arr' ||
        path.length < 2 ||
        !path.slice(1).every((k) => typeof k === 'string')
      ) {
        throw new GraphToDslError('a setContext needs a literal path')
      }
      return this.statement(
        ind,
        `scenario.context${printPropertyPath(path.slice(1) as string[])} = ${this.expr(value)}`
      )
    }
    const printed = args.map((a) =>
      isExprTree(a) && a[0] === 'lambda' ? this.lambda(a) : this.expr(a, 3)
    )
    if (has(node, 'options')) printed.push(this.wireOptions(node.options))
    return this.statement(
      ind,
      this.bind(
        node,
        `scenario.${method}(${printed.join(', ')})`,
        node.returns === true
      )
    )
  }

  private wireOptions(tree: unknown): string {
    if (!isExprTree(tree) || tree[0] !== 'obj') return this.expr(tree, 3)
    this.trackUses(tree)
    const entries = tree.slice(1).map((entry) => {
      if (!isExprTree(entry))
        throw new GraphToDslError('an option entry must be a pair')
      const [key, value] = entry
      if (key === '...') return `...${this.expr(value, 3)}`
      if (key === 'virtualUser' && typeof value === 'string') {
        return `virtualUser: virtualUsers${printPropertyPath([value])}`
      }
      return `${printPropertyKey(String(key))}: ${this.expr(value, 3)}`
    })
    return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`
  }

  private statement(ind: number, text: string): string {
    return `${this.pad(ind)}${text}`
  }

  private requireExpr(node: Node, key: string): string {
    if (!has(node, key)) {
      throw new GraphToDslError(
        `it has no ${key}, so its source cannot be written`
      )
    }
    return this.expr(node[key])
  }

  /** `const x = await call`, `x = await call`, `return await call` or `await call`. */
  private bind(node: Node, call: string, returns: boolean): string {
    if (returns) return `return await ${call}`
    if (typeof node.outputState === 'string' && node.outputState !== '') {
      return this.bindState(node.outputState, `await ${call}`)
    }
    const v = node.outputVar
    if (typeof v !== 'string' || v === '') return `await ${call}`
    if (!isIdentifier(v)) {
      throw new GraphToDslError(
        `the output variable '${v}' is not an identifier`
      )
    }
    if (this.isDeclared(v)) {
      this.assign(v, 'step')
      return `${v} = await ${call}`
    }
    this.declare(v, 'step')
    return `${this.keywordFor(v)} ${v} = await ${call}`
  }

  private nameArg(node: Node, literal: unknown): string {
    const tree = node.stepNameExpr
    if (isExprTree(tree)) return this.expr(tree)
    if (
      typeof tree === 'string' &&
      typeof literal === 'string' &&
      tree !== literal
    ) {
      throw new GraphToDslError(
        `its name expression ('${tree}') is not its name ('${literal}'), and the source can only say one`
      )
    }
    if (typeof literal === 'string') return quoteString(literal)
    if (typeof tree === 'string') return quoteString(tree)
    throw new GraphToDslError('it has no name')
  }

  private rpcCall(node: Node): string {
    const args = [this.nameArg(node, node.stepName), quoteString(node.rpcName)]
    const options: string[] = []
    const o = node.options ?? {}
    if (o.retries !== undefined)
      options.push(`retries: ${this.printLiteral(o.retries)}`)
    if (o.retryDelay !== undefined)
      options.push(`retryDelay: ${this.printLiteral(o.retryDelay)}`)
    if (node.compensate === false) options.push('compensate: false')
    if (has(node, 'inputExpr')) {
      args.push(this.expr(node.inputExpr, 3))
    } else if (options.length > 0) {
      throw new GraphToDslError('it has options but no inputExpr to carry them')
    }
    if (options.length > 0) args.push(`{ ${options.join(', ')} }`)
    this.usesWorkflow = true
    return `workflow.do(${args.join(', ')})`
  }

  private sleepCall(node: Node): string {
    if (!isExprTree(node.durationExpr) && node.duration === undefined) {
      throw new GraphToDslError('a sleep has no duration')
    }
    const duration = isExprTree(node.durationExpr)
      ? this.expr(node.durationExpr, 3)
      : this.printLiteral(node.duration)
    this.usesWorkflow = true
    return `workflow.sleep(${this.nameArg(node, node.stepName)}, ${duration})`
  }

  private waitForCall(node: Node): string {
    const entries = [`check: ${quoteString(node.checkRpc)}`]
    if (has(node, 'inputExpr'))
      entries.push(`input: ${this.expr(node.inputExpr, 3)}`)
    for (const key of ['until', 'every', 'timeout'] as const) {
      const tree = node[`${key}Expr`]
      if (tree === undefined) {
        throw new GraphToDslError(`it has no ${key}Expr`)
      }
      entries.push(
        `${key}: ${key === 'until' ? this.lambda(tree) : this.expr(tree, 3)}`
      )
    }
    this.usesWorkflow = true
    return `workflow.waitFor(${this.nameArg(node, node.stepName)}, { ${entries.join(', ')} })`
  }

  private approvalCall(node: Node): string {
    const entries: string[] = []
    if (has(node, 'approversExpr'))
      entries.push(`approvers: ${this.expr(node.approversExpr, 3)}`)
    if (has(node, 'expiryExpr'))
      entries.push(`expiry: ${this.expr(node.expiryExpr, 3)}`)
    if (has(node, 'approverScopeExpr'))
      entries.push(`approverScope: ${this.expr(node.approverScopeExpr, 3)}`)
    if (typeof node.schemaKey === 'string') {
      entries.push(`schema: ${this.schemaName(node.schemaKey)}`)
    }
    const options = entries.length > 0 ? `, { ${entries.join(', ')} }` : ''
    this.usesWorkflow = true
    return `workflow.approval(${this.nameArg(node, node.reason)}${options})`
  }

  private schemaName(key: string): string {
    const existing = this.schemaImports.get(key)
    if (existing) return existing.local
    const hash = key.lastIndexOf('#')
    if (hash <= 0)
      throw new GraphToDslError(`the schema key '${key}' is not 'file#name'`)
    const file = key.slice(0, hash)
    const name = key.slice(hash + 1)
    const taken = new Set([...this.schemaImports.values()].map((s) => s.local))
    let local = name
    for (
      let n = 2;
      taken.has(local) || this.takenNames.has(local) || SHADOWED.has(local);
      n++
    )
      local = `${name}${n}`
    const module =
      this.options.schemaImportPath?.({ key, file, name }) ?? `./${file}.js`
    this.schemaImports.set(key, { local, module, name })
    return local
  }

  private failStatement(node: Node): string {
    const name = node.errorName
    if (typeof name !== 'string' || !isIdentifier(name)) {
      throw new GraphToDslError('a fail node needs an errorName')
    }
    if (this.takenNames.has(name) || (SHADOWED.has(name) && name !== 'Error')) {
      throw new GraphToDslError(
        `'${name}' is also a workflow variable, so it cannot be thrown as a class`
      )
    }
    const module = this.options.errorImportPath?.(name)
    if (module !== undefined) this.errorImports.set(name, module)
    const message = has(node, 'messageExpr') ? this.expr(node.messageExpr) : ''
    return `throw new ${name}(${message})`
  }

  private cancelStatement(node: Node): string {
    this.usesCancel = true
    const args = node.cancelArgs
      ? node.cancelArgs.map((arg: unknown) => this.expr(arg))
      : [this.expr(['wire', 'runId'])]
    if (!node.cancelArgs && node.reason !== undefined)
      args.push(this.printLiteral(node.reason))
    return `throw new WorkflowCancelledException(${args.join(', ')})`
  }

  private derived(node: Node, ind: number): string[] {
    const v = node.outputVar
    if (typeof v !== 'string' || !isIdentifier(v)) {
      throw new GraphToDslError('it needs an output variable')
    }
    const text = this.requireExpr(node, 'expr')
    if (this.isDeclared(v)) {
      this.assign(v, 'step')
      return [this.statement(ind, `${v} = ${text}`)]
    }
    this.declare(v, 'step')
    return [this.statement(ind, `${this.keywordFor(v)} ${v} = ${text}`)]
  }

  private setStatement(node: Node, ind: number, depth: number): string[] {
    const v = node.variable
    if (typeof v !== 'string' || !isIdentifier(v)) {
      throw new GraphToDslError('a set node needs a variable')
    }
    const lines: string[] = []
    const pad = this.pad(ind)
    if (!has(node, 'expr')) {
      // No expr is `undefined`: a fresh `let x`, or `x = undefined` on a declared one.
      if (this.isDeclared(v)) {
        this.assign(v, 'state')
        lines.push(`${pad}${v} = undefined`)
      } else {
        lines.push(`${pad}let ${v}`)
        this.declare(v, 'state')
      }
      return lines
    }
    const expr = node.expr
    const declare = () => {
      if (this.isDeclared(v)) {
        this.assign(v, 'state')
      } else {
        lines.push(`${pad}let ${v}`)
        this.declare(v, 'state')
      }
    }

    let assoc: string | undefined
    try {
      this.checkRefs(expr)
      this.trackUses(expr)
      assoc = printAssocAssignment(expr, v, this.printOptions())
    } catch (e) {
      if (e instanceof UnprintableExpressionError)
        throw new GraphToDslError(e.message)
      throw e
    }
    if (assoc !== undefined) {
      declare()
      lines.push(`${pad}${assoc}`)
      return lines
    }

    const assignsWhole = has(node, 'value') || has(node, 'expression')
    if (assignsWhole) {
      const text = this.expr(expr)
      if (this.isDeclared(v)) {
        this.assign(v, 'state')
        lines.push(`${pad}${v} = ${text}`)
      } else if (depth === 0 && has(node, 'value')) {
        declare()
        lines.push(`${pad}${v} = ${text}`)
      } else {
        this.declare(v, 'state')
        lines.push(`${pad}${this.keywordFor(v)} ${v} = ${text}`)
      }
      return lines
    }

    declare()
    lines.push(`${pad}${this.updateStatement(v, expr)}`)
    return lines
  }

  private updateStatement(v: string, expr: unknown): string {
    if (
      isExprTree(expr) &&
      (expr[0] === '+' || expr[0] === '-') &&
      isExprTree(expr[1]) &&
      expr[1].length === 2 &&
      expr[1][0] === 'state' &&
      expr[1][1] === v
    ) {
      const rhs = expr[2]
      if (rhs === 1) return expr[0] === '+' ? `${v}++` : `${v}--`
      return `${v} ${expr[0]}= ${this.expr(rhs)}`
    }
    if (
      isExprTree(expr) &&
      expr[0] === 'arr' &&
      isExprTree(expr[1]) &&
      expr[1][0] === '...' &&
      isExprTree(expr[1][1]) &&
      expr[1][1].length === 2 &&
      expr[1][1][0] === 'state' &&
      expr[1][1][1] === v &&
      expr.length > 2
    ) {
      const pushed = expr
        .slice(2)
        .map((el) =>
          isExprTree(el) && el[0] === '...'
            ? `...${this.expr(el[1], 3)}`
            : this.expr(el, 3)
        )
      return `${v}.push(${pushed.join(', ')})`
    }
    return `${v} = ${this.expr(expr)}`
  }

  private branch(node: Node, ind: number, depth: number): string[] {
    const pad = this.pad(ind)
    const lines: string[] = []
    const branches: Node[] = node.branches ?? []
    if (branches.length === 0) {
      throw new GraphToDslError('a branch needs at least one condition')
    }
    branches.forEach((b, i) => {
      if (!has(b, 'conditionExpr')) {
        throw new GraphToDslError('a branch arm has no conditionExpr')
      }
      const head = `${i === 0 ? '' : '} else '}if (${this.expr(b.conditionExpr)}) {`
      lines.push(`${pad}${head}`)
      lines.push(...this.block(b.entry, node.next, ind + 1, depth + 1).lines)
    })
    if (node.elseEntry !== undefined) {
      lines.push(`${pad}} else {`)
      lines.push(
        ...this.block(node.elseEntry, node.next, ind + 1, depth + 1).lines
      )
    }
    lines.push(`${pad}}`)
    return lines
  }

  private switchStatement(node: Node, ind: number, depth: number): string[] {
    const pad = this.pad(ind)
    const lines: string[] = [
      `${pad}switch (${this.requireExpr(node, 'expr')}) {`,
    ]
    const cases: Node[] = node.cases ?? []
    const isTrailing = (entry: unknown) =>
      entry !== undefined &&
      (entry === node.defaultEntry ||
        (node.defaultEntry === undefined && entry === node.next))
    const groups: Node[][] = []
    for (const c of cases) {
      const last = groups[groups.length - 1]
      if (last && last[0]!.entry === c.entry) last.push(c)
      else groups.push([c])
    }
    // A bare label falls into whatever follows it, so it is only the graph's
    // jump to the default or the continuation when every clause after it is
    // bare as well.
    let trailingFrom = groups.length
    while (trailingFrom > 0 && isTrailing(groups[trailingFrom - 1]![0]!.entry))
      trailingFrom--
    for (const [index, group] of groups.entries()) {
      const entry = group[0]!.entry
      for (const c of group) {
        lines.push(`${pad}  case ${this.printLiteral(c.value)}:`)
      }
      if (
        entry === undefined ||
        (entry === node.next && index < trailingFrom)
      ) {
        lines.push(`${pad}    break`)
      } else if (isTrailing(entry) && index < trailingFrom) {
        throw new GraphNotStructuredError(
          'a case shares its body with the default but is followed by another case, so it cannot fall through to it'
        )
      } else if (!isTrailing(entry)) {
        const body = this.block(entry, node.next, ind + 2, depth + 1, true)
        lines.push(...body.lines)
        if (!body.terminal) lines.push(`${pad}    break`)
      }
    }
    if (node.defaultEntry !== undefined) {
      lines.push(`${pad}  default:`)
      lines.push(
        ...this.block(node.defaultEntry, node.next, ind + 2, depth + 1, true)
          .lines
      )
    }
    lines.push(`${pad}}`)
    return lines
  }

  private tryStatement(node: Node, ind: number, depth: number): string[] {
    const pad = this.pad(ind)
    const lines = [`${pad}try {`]
    lines.push(
      ...this.block(node.tryEntry, undefined, ind + 1, depth + 1).lines
    )
    const binding =
      typeof node.errorVar === 'string' && node.errorVar !== ''
        ? ` (${node.errorVar})`
        : ''
    if (binding !== '' && !isIdentifier(node.errorVar)) {
      throw new GraphToDslError(
        `the error variable '${node.errorVar}' is not an identifier`
      )
    }
    lines.push(`${pad}} catch${binding} {`)
    lines.push(
      ...this.block(
        node.catchEntry,
        undefined,
        ind + 1,
        depth + 1,
        false,
        binding === '' ? [] : [node.errorVar]
      ).lines
    )
    lines.push(`${pad}}`)
    return lines
  }

  private childCall(id: string): string {
    if (this.visited.has(id)) {
      throw new GraphNotStructuredError('reached by more than one path', id)
    }
    const child = this.nodes[id]
    if (!child)
      throw new GraphNotStructuredError(
        'a link points at a node that does not exist',
        id
      )
    if (child.flow !== undefined || typeof child.rpcName !== 'string') {
      throw new GraphToDslError('a parallel member must be a function node', id)
    }
    this.visited.add(id)
    return this.rpcCall(child)
  }

  private parallel(node: Node, ind: number): string[] {
    const ids: string[] = node.children ?? []
    const members = ids.map((id) => ({ id, node: this.nodes[id]! }))
    const calls = ids.map((id) => this.childCall(id))
    const array = `await Promise.all([${calls.join(', ')}])`
    const bound = members.map((m) => m.node?.outputVar)
    const allBound =
      bound.length > 0 && bound.every((v) => typeof v === 'string')
    const noneBound = bound.every((v) => v === undefined)
    if (typeof node.outputState === 'string') {
      if (!noneBound) {
        throw new GraphToDslError(
          'a parallel node and its members both bind a result'
        )
      }
      return [this.statement(ind, this.bindState(node.outputState, array))]
    }
    if (typeof node.outputVar === 'string') {
      if (!noneBound) {
        throw new GraphToDslError(
          'a parallel node and its members both bind a result'
        )
      }
      return [this.statement(ind, this.bindPlain(node.outputVar, array))]
    }
    if (noneBound) return [this.statement(ind, array)]
    if (!allBound) {
      throw new GraphToDslError(
        'only some members of a parallel group bind a result'
      )
    }
    for (const v of bound as string[]) {
      if (!isIdentifier(v))
        throw new GraphToDslError(`'${v}' is not an identifier`)
    }
    const names = bound as string[]
    const fresh = names.filter((n) => !this.isDeclared(n))
    if (fresh.length !== names.length) {
      throw new GraphToDslError(
        'a destructured parallel result rebinds a declared name'
      )
    }
    names.forEach((n) => this.declare(n, 'step'))
    const keyword = names.some((n) => this.keywordFor(n) === 'let')
      ? 'let'
      : 'const'
    return [this.statement(ind, `${keyword} [${names.join(', ')}] = ${array}`)]
  }

  /** A result written to a workflow variable: `x = value`, or `let x = value` at its first use. */
  private bindState(name: string, valueText: string): string {
    if (!isIdentifier(name)) {
      throw new GraphToDslError(
        `the workflow variable '${name}' is not an identifier`
      )
    }
    if (this.isDeclared(name)) {
      this.assign(name, 'state')
      return `${name} = ${valueText}`
    }
    this.declare(name, 'state')
    return `let ${name} = ${valueText}`
  }

  private bindPlain(name: string, valueText: string): string {
    if (!isIdentifier(name))
      throw new GraphToDslError(`'${name}' is not an identifier`)
    if (this.isDeclared(name)) {
      this.assign(name, 'step')
      return `${name} = ${valueText}`
    }
    this.declare(name, 'step')
    return `${this.keywordFor(name)} ${name} = ${valueText}`
  }

  /**
   * The expression a loop iterates. A literal array is a module-level
   * constant in source (the compiler inlines it), and the loop names it.
   */
  private loopSource(node: Node): string {
    const tree = node.sourceExpr
    if (
      isExprTree(tree) &&
      (tree[0] === 'arr' || tree[0] === 'obj') &&
      isLiteralTree(tree)
    ) {
      let n = 1
      while (this.takenNames.has(`loopSource${n}`)) n++
      const name = `loopSource${n}`
      this.takenNames.add(name)
      this.moduleConstants.push(`const ${name} = ${this.expr(tree)}`)
      return name
    }
    return this.requireExpr(node, 'sourceExpr')
  }

  /** A parallel loop body is one step, or an if/switch whose arms are one step each. */
  private checkParallelBody(node: Node): void {
    for (const key of ['itemVar', 'indexVar']) {
      if (node[key] !== undefined && !isIdentifier(node[key])) {
        throw new GraphToDslError(
          `the ${key} '${String(node[key])}' is not an identifier`
        )
      }
    }
    const first = this.nodes[node.childEntry]
    if (!first) return
    const steps: Node[] = []
    const arms = (entries: unknown[]) => {
      for (const id of entries) {
        if (typeof id === 'string' && this.nodes[id])
          steps.push(this.nodes[id]!)
      }
    }
    if (first.flow === 'branch') {
      arms([
        ...(first.branches ?? []).map((b: Node) => b.entry),
        first.elseEntry,
      ])
      if (first.next !== undefined) steps.push(first)
    } else if (first.flow === 'switch') {
      arms([
        ...(first.cases ?? []).map((c: Node) => c.entry),
        first.defaultEntry,
      ])
      if (first.next !== undefined) steps.push(first)
    } else {
      steps.push(first)
    }
    for (const step of steps) {
      if (step.next !== undefined) {
        throw new GraphToDslError(
          'a parallel loop body runs only its first step, and this one has more after it',
          step.nodeId
        )
      }
    }
    const bound = new Set(
      steps.map((step) => step.outputVar).filter((v) => v !== undefined)
    )
    const expected = node.resultVar === undefined ? [] : [node.resultVar]
    if (
      bound.size !== expected.length ||
      [...bound].some((v) => !expected.includes(v))
    ) {
      throw new GraphToDslError(
        `the loop's resultVar (${String(node.resultVar)}) is not the name its step binds (${[...bound].join(', ') || 'none'})`
      )
    }
  }

  private fanout(node: Node, ind: number, depth: number): string[] {
    const pad = this.pad(ind)
    const itemVar = node.itemVar
    if (typeof itemVar !== 'string' || !isIdentifier(itemVar)) {
      throw new GraphToDslError('a fanout needs an itemVar')
    }
    const source = this.loopSource(node)
    if (node.mode === 'sequential') {
      const body = this.block(
        node.childEntry,
        undefined,
        ind + 1,
        depth + 1,
        false,
        [itemVar]
      )
      return [
        `${pad}for (const ${itemVar} of ${source}) {`,
        ...body.lines,
        `${pad}}`,
      ]
    }
    if (node.mode !== 'parallel') {
      throw new GraphToDslError(`an unknown fanout mode '${String(node.mode)}'`)
    }
    const params =
      typeof node.indexVar === 'string'
        ? `${itemVar}, ${node.indexVar}`
        : itemVar
    this.checkParallelBody(node)
    const scope = this.pushScope()
    const inner: string[] = []
    try {
      this.bindItem(itemVar)
      if (typeof node.indexVar === 'string') this.bindItem(node.indexVar)
      inner.push(...this.hoistLines(scope, ind + 1))
      inner.push(
        ...this.walk(node.childEntry, undefined, ind + 1, depth + 1).lines
      )
      for (const after of node.after ?? []) {
        inner.push(
          ...this.setStatement({ ...after, flow: 'set' }, ind + 1, depth + 1)
        )
      }
      if (has(node, 'itemResultExpr')) {
        inner.push(
          `${this.pad(ind + 1)}return ${this.expr(node.itemResultExpr)}`
        )
      }
    } finally {
      this.scopes.pop()
    }
    const call = [
      `await Promise.all(${source}.map(async (${params}) => {`,
      ...inner,
      `${pad}}))`,
    ]
    const text = call.join('\n')
    const head =
      typeof node.outputState === 'string'
        ? this.bindState(node.outputState, text)
        : typeof node.outputVar === 'string'
          ? this.bindPlain(node.outputVar, text)
          : text
    return [`${pad}${head}`]
  }
}

/**
 * Writes a compiled DSL workflow graph back as a `pikkuWorkflowFunc`. The
 * source compiles to the same graph; comments, formatting and local names the
 * graph does not keep are not recovered.
 *
 * Throws {@link GraphNotStructuredError} when the graph is not the shape the
 * DSL compiler produces, and {@link GraphToDslError} when a node has no DSL
 * construct.
 */
export function graphToDslWorkflow(
  graph: SerializedWorkflowGraph,
  options: GraphToDslOptions = {}
): string {
  if (graph.source !== 'dsl' && graph.source !== 'scenario') {
    throw new GraphNotStructuredError(
      `the workflow's source is '${graph.source}', not 'dsl' or 'scenario'`
    )
  }
  if (
    graph.source === 'dsl' &&
    (graph as { virtualUsers?: unknown[] }).virtualUsers?.length
  ) {
    throw new GraphToDslError(
      'a virtual user named in a step option is not kept on the node'
    )
  }
  const harness = harnessRunName(graph)
  if (harness !== undefined) return harnessWorkflowSource(graph, harness)
  return new Emitter(graph, options).emit()
}

/**
 * The harness a `pikkuHarnessWorkflowFunc` graph runs: its one node is a
 * `runHarness(name, data)` wireCall that returns.
 */
function harnessRunName(graph: SerializedWorkflowGraph): string | undefined {
  const nodes = Object.values(graph.nodes) as Node[]
  if (nodes.length !== 1) return undefined
  const [node] = nodes
  if (node.flow !== 'wireCall' || node.method !== 'runHarness') return undefined
  const args: unknown[] = Array.isArray(node.args) ? node.args : []
  const [name, input] = args
  if (
    typeof name !== 'string' ||
    JSON.stringify(input) !== JSON.stringify(['data']) ||
    node.returns !== true
  ) {
    throw new GraphToDslError(
      'a runHarness call must be runHarness(name, data) and return its result'
    )
  }
  return name
}

function harnessWorkflowSource(
  graph: SerializedWorkflowGraph,
  harness: string
): string {
  if (!isIdentifier(graph.name)) {
    throw new GraphToDslError(
      `the workflow name '${graph.name}' is not an identifier`
    )
  }
  const config = [`  harness: ${quoteString(harness)},`]
  for (const key of [
    'title',
    'description',
    'tags',
    'expose',
    'auth',
  ] as const) {
    if (graph[key] !== undefined)
      config.push(`  ${key}: ${printJsonValue(graph[key])},`)
  }
  return [
    `import { pikkuHarnessWorkflowFunc } from '@pikku/harness'`,
    '',
    `export const ${graph.name} = pikkuHarnessWorkflowFunc({`,
    ...config,
    '})',
    '',
  ].join('\n')
}
