import type { InspectorState } from '@pikku/inspector'
import type { AtomicStore, CompiledAtomicFunction } from '@pikku/core/services'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'

type Declarations = NonNullable<InspectorState['atomicFunctions']>
type Node = Declarations[number]['config']
type Key = CompiledAtomicFunction['keys'][number]

const operators = new Map(
  Object.entries({
    EqualsEqualsEqualsToken: '==',
    ExclamationEqualsEqualsToken: '~=',
    LessThanToken: '<',
    GreaterThanToken: '>',
    LessThanEqualsToken: '<=',
    GreaterThanEqualsToken: '>=',
    AmpersandAmpersandToken: 'and',
    BarBarToken: 'or',
    PlusToken: '+',
    MinusToken: '-',
    AsteriskToken: '*',
  })
)
const arithmetic = new Set(['+', '-', '*'])
const reads = new Map(
  Object.entries({
    get: 2,
    read: 2,
    exists: 1,
    remaining: 1,
    active: 1,
    expired: 2,
    fieldCount: 1,
    streamLength: 1,
    counters: 2,
  } satisfies Partial<Record<keyof AtomicStore, number>>)
)
const writes = new Map(
  Object.entries({
    set: 3,
    del: 2,
    increment: 3,
    decrement: 3,
    lease: 3,
    release: 2,
    expire: 2,
    append: 3,
    appendFields: 3,
  } satisfies Partial<Record<keyof AtomicStore, number>>)
)

// Lua 5.1 accepts decimal byte escapes. JSON's \uXXXX is not a Lua escape.
const quote = (s: string) => {
  let result = '"'
  for (const c of s) {
    const code = c.charCodeAt(0)
    result +=
      code < 32 || c === '"' || c === '\\'
        ? '\\' + String(code).padStart(3, '0')
        : c
  }
  return result + '"'
}

export function compileAtomic({
  name,
  sourceFile,
  config,
}: Declarations[number]) {
  function fail(message: string): never {
    throw new Error(`${sourceFile}: pikkuAtomicFunc '${name}': ${message}`)
  }
  function parts(n: Node, kind: string, count?: number) {
    if (
      n?.kind !== kind ||
      (count !== undefined && (n.children?.length ?? 0) !== count)
    )
      fail(
        `Expected ${kind}, received ${n?.kind ?? 'missing node'} with unsupported syntax`
      )
    return n.children ?? []
  }
  function id(n: Node) {
    parts(n, 'Identifier', 0)
    return n.text || fail('Missing identifier')
  }
  const properties = new Map<string, Node>()
  for (const entry of parts(config, 'ObjectLiteralExpression')) {
    const [key, value] = parts(entry, 'PropertyAssignment', 2)
    if (properties.has(id(key))) fail('Duplicate declaration property')
    properties.set(id(key), value)
  }
  const [modifier, first, second, arrow, body] = parts(
    properties.get('func') ?? fail('Declare an inline func arrow'),
    'ArrowFunction',
    5
  )
  parts(modifier, 'AsyncKeyword')
  parts(arrow, 'EqualsGreaterThanToken')
  const store = id(parts(first, 'Parameter', 1)[0])
  const inputs = new Set<string>()
  const locals = new Map<string, string>()
  const keys: Key[] = []
  let writing = false
  let nextLocal = 0

  function bind(key: string, value: string) {
    if (key === store || locals.has(key)) fail(`Duplicate binding '${key}'`)
    locals.set(key, value)
  }
  for (const binding of parts(
    parts(second, 'Parameter', 1)[0],
    'ObjectBindingPattern'
  )) {
    const field = id(parts(binding, 'BindingElement', 1)[0])
    inputs.add(field)
    bind(field, `data[${quote(field)}]`)
  }
  function keyRef(n: Node) {
    const key: Key =
      n.kind === 'StringLiteral' ? (n.text ?? '') : { input: id(n) }
    if (!key || (typeof key === 'object' && !inputs.has(key.input)))
      fail('Use a literal store key or a destructured input field')
    let index = keys.findIndex((k) =>
      typeof k === 'string'
        ? k === key
        : typeof key === 'object' && k.input === key.input
    )
    if (index < 0) index = keys.push(key) - 1
    return `keys[${index + 1}]`
  }
  function call(n: Node, write: boolean): string {
    const [callee, key, ...args] = parts(
      parts(n, 'AwaitExpression', 1)[0],
      'CallExpression'
    )
    if (callee?.kind !== 'PropertyAccessExpression') {
      fail(
        `Only awaited ${store} methods are allowed. Move '${callee?.text ?? 'external call'}' outside the atomic function.`
      )
    }
    const [owner, method] = parts(callee, 'PropertyAccessExpression', 2)
    const op = id(method)
    if (
      id(owner) !== store ||
      (write ? writes : reads).get(op) !== args.length + 1 ||
      !key
    )
      fail(
        `Unsupported store ${write ? 'write' : 'read'} '${op}' or wrong argument count`
      )
    if (writing && !write) fail('Read and check all state before writing')
    const argsLua = [keyRef(key), ...args.map(expr)]
    if (write) writing = true
    return `store.${op}(${argsLua.join(', ')})`
  }
  function condition(n: Node): string {
    if (n.kind === 'ParenthesizedExpression') {
      return condition(parts(n, n.kind, 1)[0])
    }
    const value = expr(n)
    if (n.kind === 'TrueKeyword' || n.kind === 'FalseKeyword') return value
    if (n.kind === 'BinaryExpression') {
      const [, token] = parts(n, n.kind, 3)
      // Comparisons return booleans. Logical operands are checked recursively.
      if (!arithmetic.has(operators.get(token.kind)!)) return value
    }
    return `boolean(${value})`
  }
  function expr(n: Node): string {
    switch (n.kind) {
      case 'Identifier':
        return locals.get(id(n)) ?? fail(`Unknown name '${id(n)}'`)
      case 'StringLiteral':
        return quote(n.text ?? '')
      case 'NumericLiteral': {
        const value = Number(n.text)
        if (!Number.isSafeInteger(value)) fail('Use safe integer literals')
        return String(value)
      }
      case 'TrueKeyword':
        return 'true'
      case 'FalseKeyword':
        return 'false'
      case 'NullKeyword':
        return 'cjson.null'
      case 'AwaitExpression':
        return call(n, false)
      case 'ParenthesizedExpression':
        return expr(parts(n, n.kind, 1)[0])
      case 'PropertyAccessExpression': {
        const [owner, field] = parts(n, n.kind, 2)
        if (id(field) === 'length') return `store.length(${expr(owner)})`
        return `${expr(owner)}[${quote(id(field))}]`
      }
      case 'BinaryExpression': {
        const [a, token, b] = parts(n, n.kind, 3)
        const op =
          operators.get(token.kind) ??
          fail(`Unsupported operator ${token.kind}`)
        if (op === 'and' || op === 'or')
          return `(${condition(a)} ${op} ${condition(b)})`
        const left = expr(a)
        const right = expr(b)
        if (arithmetic.has(op))
          return `integer(integer(${left}) ${op} integer(${right}))`
        return `(${left} ${op} ${right})`
      }
      case 'ObjectLiteralExpression': {
        const fields = parts(n, n.kind)
        if (!fields.length) fail('Return a nonempty object')
        return (
          '{' +
          fields
            .map((p) => {
              const [k, v] = parts(p, 'PropertyAssignment', 2)
              return `[${quote(id(k))}] = ${expr(v)}`
            })
            .join(', ') +
          '}'
        )
      }
      default:
        return fail(`Unsupported expression ${n.kind}`)
    }
  }
  // Loops are top-level and inputs are immutable. Reaching a second loop
  // over the same list means the first one already checked its bound.
  const checkedLists = new Set<string>()
  function statement(n: Node, inLoop = false): string {
    switch (n.kind) {
      case 'ReturnStatement':
        return `return ${expr(parts(n, n.kind, 1)[0])}`
      case 'ExpressionStatement':
        return call(parts(n, n.kind, 1)[0], true)
      case 'VariableStatement': {
        const [key, value] = parts(
          parts(parts(n, n.kind, 1)[0], 'VariableDeclarationList', 1)[0],
          'VariableDeclaration',
          2
        )
        const init = expr(value)
        const ref = 'v' + ++nextLocal
        bind(id(key), ref)
        return `local ${ref} = ${init}`
      }
      case 'IfStatement': {
        if (writing) fail('All guard returns must precede writes')
        const [check, branch] = parts(n, n.kind, 2)
        const when = condition(check)
        const body = branch.kind === 'Block' ? parts(branch, 'Block') : [branch]
        const ret = body.at(-1)
        if (ret?.kind !== 'ReturnStatement') fail('End a guard with a return')
        const lines = body.map((child) => {
          if (child !== ret) parts(child, 'ExpressionStatement', 1)
          return statement(child)
        })
        // The branch returned, so nothing it wrote is pending after it.
        writing = false
        return `if ${when} then ${lines.join('\n')} end`
      }
      case 'ForOfStatement': {
        if (inLoop) fail('Nested loops are unsupported')
        const [list, source, block] = parts(n, n.kind, 3)
        const [binding] = parts(
          parts(list, 'VariableDeclarationList', 1)[0],
          'VariableDeclaration',
          1
        )
        if (!inputs.has(id(source))) fail('Iterate over a bounded input list')
        const scope = new Map(locals)
        const item = 'v' + ++nextLocal
        bind(id(binding), item)
        const loop = parts(block, 'Block').map((child) => {
          if (child.kind === 'ReturnStatement')
            fail('Use a guard return inside a loop')
          return statement(child, true)
        })
        // The next item's guard would run after this item's writes.
        if (
          writing &&
          parts(block, 'Block').some((c) => c.kind === 'IfStatement')
        )
          fail('Check every item in one loop, then write in a second')
        locals.clear()
        for (const [k, v] of scope) locals.set(k, v)
        const ref = expr(source)
        const iterable = checkedLists.has(ref) ? ref : `list(${ref})`
        checkedLists.add(ref)
        return `for _, ${item} in ipairs(${iterable}) do\n${loop.join('\n')}\nend`
      }
      default:
        return fail(`Unsupported statement ${n.kind}`)
    }
  }
  const statements = parts(body, 'Block')
  if (statements.at(-1)?.kind !== 'ReturnStatement')
    fail('End the operation with a return')
  const lua = statements
    .map((s, i) => {
      if (s.kind === 'ReturnStatement' && i !== statements.length - 1)
        fail('Unreachable statement after return')
      return statement(s)
    })
    .join('\n')
  return { keys, lua }
}

export function serializeAtomicFunctions(
  file: string,
  definitions: Declarations,
  mappings: Record<string, string>
) {
  const imports: string[] = []
  const entries = definitions.map((d, i) => {
    const from = getFileImportRelativePath(file, d.sourceFile, mappings)
    if (!/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(d.name))
      throw new Error('Invalid atomic export name')
    imports.push(`import { ${d.name} as op${i} } from ${JSON.stringify(from)}`)
    const { keys, lua } = compileAtomic(d)
    return `{ definition: op${i}, keys: ${JSON.stringify(keys)}, lua: ${JSON.stringify(lua)} }`
  })
  return `${imports.join('\n')}\nexport const atomicFunctions = [\n${entries.join(',\n')}\n] as const\n`
}
