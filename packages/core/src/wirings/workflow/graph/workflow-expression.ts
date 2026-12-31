/**
 * Evaluates the expression trees the inspector compiles out of a DSL
 * workflow body (conditions, assignments, step inputs, return values).
 * The format is a closed set of operators; each one is implemented with the
 * JavaScript operator it stands for, so results match the source.
 */

export type ExpressionScope = {
  data: unknown
  state: Record<string, unknown>
  step: Record<string, unknown>
  item: Record<string, unknown>
  /** The run's wire, read by `["wire", "prop", …]`: what a wire extension exposes. */
  wire?: unknown
  /** The wire properties the run's extension declared readable. */
  wireReadable?: readonly string[]
}

const MAX_DEPTH = 64
const MAX_NODES = 10_000
const MAX_STEPS = 1_000_000
const MAX_STRING = 1_048_576
const MAX_ARRAY = 100_000

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const BINARY: Record<string, (a: any, b: any) => unknown> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '%': (a, b) => a % b,
  '===': (a, b) => a === b,
  '!==': (a, b) => a !== b,
  // eslint-disable-next-line eqeqeq
  '==': (a, b) => a == b,
  // eslint-disable-next-line eqeqeq
  '!=': (a, b) => a != b,
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
}

const UNARY: Record<string, (a: any) => unknown> = {
  '!': (a) => !a,
  neg: (a) => -a,
  pos: (a) => +a,
}

const REFS = new Set(['data', 'state', 'step', 'item', 'wire'])
const SHORT_CIRCUIT = new Set(['&&', '||', '??'])
const ARRAY_HELPERS = new Set([
  'map',
  'filter',
  'some',
  'every',
  'find',
  'reduce',
])

const STRING_METHODS = new Set([
  'startsWith',
  'endsWith',
  'split',
  'trim',
  'toLowerCase',
  'toUpperCase',
])
const STRING_OR_ARRAY_METHODS = new Set(['includes', 'slice'])
const METHODS = new Set([
  ...STRING_METHODS,
  ...STRING_OR_ARRAY_METHODS,
  'join',
  'toFixed',
  ...ARRAY_HELPERS,
])

const FUNCTIONS: Record<string, (...args: any[]) => unknown> = {
  String: (v) => String(v),
  Number: (v) => Number(v),
  Boolean: (v) => Boolean(v),
  'JSON.stringify': (v) => JSON.stringify(v),
  'Object.keys': (v) => Object.keys(v),
  'Object.values': (v) => Object.values(v),
  'Object.entries': (v) => Object.entries(v),
  'Math.min': Math.min,
  'Math.max': Math.max,
  'Math.round': Math.round,
  'Math.floor': Math.floor,
  'Math.ceil': Math.ceil,
  'Math.abs': Math.abs,
}

const OPERATORS = new Set([
  'undef',
  ...REFS,
  'get',
  'get?',
  ...Object.keys(BINARY),
  ...SHORT_CIRCUIT,
  ...Object.keys(UNARY),
  '?:',
  'tpl',
  'arr',
  'obj',
  'call',
  'fn',
  'assoc',
])

const fail = (message: string): never => {
  throw new Error(`Workflow expression: ${message}`)
}

const isNode = (v: unknown): v is unknown[] => Array.isArray(v)

/**
 * Checks a tree before it is run: known operators, methods and functions
 * only, lambdas only as array-helper arguments, and bounded depth and size.
 */
export const validateExpression = (tree: unknown): void => {
  let nodes = 0
  const visit = (node: unknown, depth: number, lambdaAllowed: boolean) => {
    if (++nodes > MAX_NODES) fail(`tree has more than ${MAX_NODES} nodes`)
    if (depth > MAX_DEPTH) fail(`tree is deeper than ${MAX_DEPTH}`)
    if (node === null || ['string', 'number', 'boolean'].includes(typeof node))
      return
    if (!isNode(node)) fail(`an object is not an expression; use ["obj", ...]`)
    const [op, ...args] = node as unknown[]
    if (op === 'lambda') {
      if (!lambdaAllowed) fail('a lambda may only be an array helper argument')
      const [params, body] = args
      if (!isNode(params) || !params.every((p) => typeof p === 'string')) {
        fail('lambda parameters must be names')
      }
      visit(body, depth + 1, false)
      return
    }
    if (typeof op !== 'string' || !OPERATORS.has(op)) {
      fail(`unknown expression operator '${String(op)}'`)
    }
    if (REFS.has(op as string)) {
      for (const key of args) checkKey(key)
      return
    }
    if (op === 'call') {
      const [method, target, ...rest] = args
      if (typeof method !== 'string' || !METHODS.has(method)) {
        fail(`method '${String(method)}' is not allowed`)
      }
      visit(target, depth + 1, false)
      rest.forEach((a, i) =>
        visit(a, depth + 1, i === 0 && ARRAY_HELPERS.has(method as string))
      )
      return
    }
    if (op === 'fn') {
      const [name, ...rest] = args
      if (typeof name !== 'string' || !(name in FUNCTIONS)) {
        fail(`function '${String(name)}' is not allowed`)
      }
      rest.forEach((a) => visit(a, depth + 1, false))
      return
    }
    if (op === 'obj') {
      for (const entry of args) {
        if (!isNode(entry))
          fail('an object entry must be [key, value] or ["...", value]')
        const [key, value] = entry as unknown[]
        if (key !== '...' && typeof key !== 'string')
          fail('an object key must be a string')
        visit(value, depth + 1, false)
      }
      return
    }
    if (op === 'assoc') {
      const [target, path, value] = args
      if (!isNode(path)) fail('assoc needs a path')
      ;(path as unknown[]).forEach(checkKey)
      visit(target, depth + 1, false)
      visit(value, depth + 1, false)
      return
    }
    if (op === 'arr') {
      for (const el of args) {
        if (isNode(el) && el[0] === '...') visit(el[1], depth + 1, false)
        else visit(el, depth + 1, false)
      }
      return
    }
    args.forEach((a) => visit(a, depth + 1, false))
  }
  visit(tree, 0, false)
}

const checkKey = (key: unknown): void => {
  if (typeof key !== 'string' && typeof key !== 'number') {
    fail('a path element must be a string or a number')
  }
  if (typeof key === 'string' && FORBIDDEN_KEYS.has(key)) {
    fail(`property '${key}' is not allowed`)
  }
}

const SHORT = Symbol('optional chain short-circuit')

const describe = (v: unknown) => (v === null ? 'null' : 'undefined')

const readProperty = (obj: any, key: unknown): unknown => {
  checkKey(key)
  if (obj === null || obj === undefined) {
    throw new TypeError(
      `Cannot read properties of ${describe(obj)} (reading '${String(key)}')`
    )
  }
  if (key === 'length' && (typeof obj === 'string' || Array.isArray(obj))) {
    return obj.length
  }
  if (typeof obj === 'string') {
    // Only a canonical numeric key is an index: 'abc'['01'] is undefined.
    return typeof key === 'number' || String(Number(key)) === key
      ? obj[Number(key)]
      : undefined
  }
  if (typeof obj !== 'object') return undefined
  return Object.prototype.hasOwnProperty.call(obj, key as PropertyKey)
    ? (obj as Record<PropertyKey, unknown>)[key as PropertyKey]
    : undefined
}

/**
 * A read along a path: a value's own field, as readProperty reads it. A name
 * the value only inherits (`toString`, an array's `map`, a string's
 * `toUpperCase`) is a function in the body and has no value here, so the read
 * fails rather than answer undefined. The compiler refuses such a read when it
 * can see the name; this catches one it cannot, a computed key.
 */
const readMember = (obj: any, key: unknown): unknown => {
  const v = readProperty(obj, key)
  if (
    v === undefined &&
    typeof key === 'string' &&
    !Object.prototype.hasOwnProperty.call(Object(obj), key) &&
    key in Object(obj)
  ) {
    fail(
      `'${key}' is a member the value inherits, not one of its own fields; a workflow reads only own fields`
    )
  }
  return v
}

const defineData = (
  target: Record<string, unknown>,
  key: string,
  value: unknown
) => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

const assoc = (obj: any, path: unknown[], value: unknown): unknown => {
  const [key, ...rest] = path
  checkKey(key)
  if (obj === null || obj === undefined) {
    throw new TypeError(
      `Cannot set properties of ${describe(obj)} (setting '${String(key)}')`
    )
  }
  const copy: any = Array.isArray(obj) ? [...obj] : { ...obj }
  const next =
    rest.length === 0 ? value : assoc(readProperty(obj, key), rest, value)
  if (Array.isArray(copy)) copy[key as number] = next
  else defineData(copy, String(key), next)
  return copy
}

const notAFunction = (method: string): never => {
  throw new TypeError(`${method} is not a function`)
}

/** Evaluates a validated tree against the run's values. */
export const evaluateExpression = (
  tree: unknown,
  scope: ExpressionScope,
  items: Record<string, unknown> = {}
): unknown => {
  let steps = 0

  const capped = (v: unknown): unknown => {
    if (typeof v === 'string' && v.length > MAX_STRING) {
      fail(`string result is larger than ${MAX_STRING} characters`)
    }
    if (Array.isArray(v) && v.length > MAX_ARRAY) {
      fail(`array result is larger than ${MAX_ARRAY} elements`)
    }
    return v
  }

  const value = (node: unknown, items: Record<string, unknown>): unknown => {
    const v = chain(node, items)
    return v === SHORT ? undefined : v
  }

  const readPath = (root: unknown, path: unknown[]): unknown =>
    path.reduce((acc, key) => readMember(acc, key), root)

  const chain = (node: unknown, items: Record<string, unknown>): unknown => {
    if (++steps > MAX_STEPS)
      fail(`evaluation budget of ${MAX_STEPS} steps exceeded`)
    if (!isNode(node)) {
      if (node !== null && typeof node === 'object') {
        fail('an object is not an expression; use ["obj", ...]')
      }
      return node
    }
    const [op, ...args] = node
    switch (op) {
      case 'undef':
        return undefined
      case 'lambda': {
        // A wire call's argument: a predicate the wire method calls back, as
        // often as it likes, so each call is its own evaluation and budget.
        const [, params, body] = node as [string, string[], unknown]
        return (...callArgs: unknown[]) => {
          const inner: Record<string, unknown> = { ...items }
          params.forEach((p, i) => defineData(inner, p, callArgs[i]))
          return evaluateExpression(body, scope, inner)
        }
      }
      case 'data':
        return readPath(scope.data, args)
      case 'wire': {
        const [prop, ...path] = args
        if (typeof prop !== 'string' || !scope.wireReadable?.includes(prop)) {
          fail(`the wire property '${String(prop)}' is not readable`)
        }
        const read = readPath(readProperty(scope.wire, prop), path)
        if (typeof read === 'function') {
          fail(`the wire property '${String(prop)}' is not a value`)
        }
        return read
      }
      case 'state':
      case 'step':
      case 'item': {
        const [name, ...path] = args
        const source =
          op === 'item' &&
          Object.prototype.hasOwnProperty.call(items, name as string)
            ? items
            : (scope[op] as Record<string, unknown>)
        return readPath(readProperty(source, name), path)
      }
      case 'get':
      case 'get?': {
        const target = chain(args[0], items)
        if (target === SHORT) return SHORT
        if (op === 'get?' && (target === null || target === undefined))
          return SHORT
        return readMember(target, value(args[1], items))
      }
      case '&&': {
        const a = value(args[0], items)
        return a ? value(args[1], items) : a
      }
      case '||': {
        const a = value(args[0], items)
        return a ? a : value(args[1], items)
      }
      case '??': {
        const a = value(args[0], items)
        return a ?? value(args[1], items)
      }
      case '?:':
        return value(args[0], items)
          ? value(args[1], items)
          : value(args[2], items)
      case 'tpl': {
        let out = ''
        args.forEach((part, i) => {
          out += i % 2 === 0 ? (part as string) : `${value(part, items)}`
        })
        return capped(out)
      }
      case 'arr': {
        const out: unknown[] = []
        for (const el of args) {
          if (isNode(el) && el[0] === '...') {
            const spread = value(el[1], items)
            if (typeof spread !== 'string' && !Array.isArray(spread)) {
              throw new TypeError(`${describeType(spread)} is not iterable`)
            }
            out.push(...spread)
          } else {
            out.push(value(el, items))
          }
          capped(out)
        }
        return out
      }
      case 'obj': {
        const out: Record<string, unknown> = {}
        for (const entry of args as unknown[][]) {
          const [key, v] = entry
          if (key === '...') {
            const spread = value(v, items)
            if (spread === null || spread === undefined) continue
            const source = Object(spread)
            for (const k of Object.keys(source)) defineData(out, k, source[k])
          } else {
            defineData(out, key as string, value(v, items))
          }
        }
        return out
      }
      case 'assoc':
        return assoc(
          value(args[0], items),
          args[1] as unknown[],
          value(args[2], items)
        )
      case 'fn': {
        const [name, ...rest] = args
        const fn =
          FUNCTIONS[name as string] ??
          fail(`function '${String(name)}' is not allowed`)
        return capped(fn(...rest.map((a) => value(a, items))))
      }
      case 'call':
        return capped(call(args, items))
    }
    if (typeof op === 'string' && op in BINARY) {
      return capped(BINARY[op]!(value(args[0], items), value(args[1], items)))
    }
    if (typeof op === 'string' && op in UNARY) {
      return UNARY[op]!(value(args[0], items))
    }
    return fail(`unknown expression operator '${String(op)}'`)
  }

  const lambda = (node: unknown, items: Record<string, unknown>) => {
    if (!isNode(node) || node[0] !== 'lambda')
      fail('an array helper needs a lambda')
    const [, params, body] = node as [string, string[], unknown]
    return (...args: unknown[]) => {
      const inner: Record<string, unknown> = { ...items }
      params.forEach((p, i) => defineData(inner, p, args[i]))
      return value(body, inner)
    }
  }

  const call = (args: unknown[], items: Record<string, unknown>): unknown => {
    const [method, targetNode, ...rest] = args as [
      string,
      unknown,
      ...unknown[],
    ]
    const target: any = value(targetNode, items)
    if (target === null || target === undefined) {
      throw new TypeError(
        `Cannot read properties of ${describe(target)} (reading '${method}')`
      )
    }
    if (ARRAY_HELPERS.has(method)) {
      if (!Array.isArray(target)) notAFunction(method)
      const fn = lambda(rest[0], items)
      const list: unknown[] = target
      switch (method) {
        case 'reduce':
          return list.reduce(
            (acc, el, i) => fn(acc, el, i, list),
            value(rest[1], items)
          )
        case 'map':
          return list.map((el, i) => fn(el, i, list))
        case 'filter':
          return list.filter((el, i) => fn(el, i, list))
        case 'some':
          return list.some((el, i) => fn(el, i, list))
        case 'every':
          return list.every((el, i) => fn(el, i, list))
        default:
          return list.find((el, i) => fn(el, i, list))
      }
    }
    const argValues = rest.map((a) => value(a, items))
    const isString = typeof target === 'string'
    const ok =
      (STRING_METHODS.has(method) && isString) ||
      (STRING_OR_ARRAY_METHODS.has(method) &&
        (isString || Array.isArray(target))) ||
      (method === 'join' && Array.isArray(target)) ||
      (method === 'toFixed' && typeof target === 'number')
    if (!ok) notAFunction(method)
    return target[method](...argValues)
  }

  return value(tree, items)
}

const describeType = (v: unknown) =>
  v === null ? 'null' : v === undefined ? 'undefined' : typeof v
