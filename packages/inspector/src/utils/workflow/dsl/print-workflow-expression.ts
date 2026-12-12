/**
 * Prints a workflow expression tree (the JSON operator format the compilers
 * emit and `workflow-expression.ts` in core evaluates) back to a TypeScript
 * expression, parenthesised only where JavaScript precedence needs it.
 */

export class UnprintableExpressionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnprintableExpressionError'
  }
}

export interface PrintExpressionOptions {
  /** The name the workflow's input parameter is printed as. */
  dataName: string
  /** The `["wire", prop]` roots this source may print: only a scenario's `virtualUsers`. */
  wireNames?: readonly string[]
  /**
   * The name the run's wire is printed as (`workflow`, or a scenario's
   * `scenario`): `["wire", "runId"]` and `["wire", "name"]` print as its
   * `runId` and `name`.
   */
  wireObject?: string
}

/** What every run's wire carries, read as `workflow.runId` and `workflow.name`. */
const WIRE_VALUES = new Set(['runId', 'name'])

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

const PREC = {
  lambda: 1,
  ternary: 2,
  coalesce: 3,
  or: 4,
  and: 5,
  equality: 9,
  relational: 10,
  additive: 12,
  multiplicative: 13,
  unary: 15,
  member: 18,
  primary: 20,
} as const

const BINARY_PREC: Record<string, number> = {
  '??': PREC.coalesce,
  '||': PREC.or,
  '&&': PREC.and,
  '===': PREC.equality,
  '!==': PREC.equality,
  '==': PREC.equality,
  '!=': PREC.equality,
  '<': PREC.relational,
  '<=': PREC.relational,
  '>': PREC.relational,
  '>=': PREC.relational,
  '+': PREC.additive,
  '-': PREC.additive,
  '*': PREC.multiplicative,
  '/': PREC.multiplicative,
  '%': PREC.multiplicative,
}

const REFS = new Set(['data', 'state', 'step', 'item', 'wire'])

const isNode = (v: unknown): v is unknown[] => Array.isArray(v)

const RESERVED = new Set(
  (
    'break case catch class const continue debugger default delete do else enum export extends ' +
    'false finally for function if import in instanceof new null return super switch this throw ' +
    'true try typeof var void while with yield let static implements interface package private ' +
    'protected public await async undefined arguments eval of'
  ).split(' ')
)

/** A name a variable, workflow or parameter can have in the source. */
export const isIdentifier = (name: string): boolean =>
  IDENTIFIER.test(name) && !RESERVED.has(name)

export const quoteString = (value: string): string => {
  const singles = value.split("'").length - 1
  const doubles = value.split('"').length - 1
  const quote = singles > doubles ? '"' : "'"
  let out = ''
  for (const ch of value) {
    const code = ch.codePointAt(0)!
    if (ch === '\\') out += '\\\\'
    else if (ch === quote) out += `\\${quote}`
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code < 0x20 || code === 0x2028 || code === 0x2029 || code === 0x7f)
      out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += ch
  }
  return `${quote}${out}${quote}`
}

const templatePart = (value: string): string => {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!
    const code = ch.charCodeAt(0)
    if (ch === '\\') out += '\\\\'
    else if (ch === '`') out += '\\`'
    else if (ch === '$' && value[i + 1] === '{') out += '\\$'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code < 0x20 || code === 0x2028 || code === 0x2029 || code === 0x7f)
      out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += ch
  }
  return out
}

const printNumber = (n: number): string => {
  if (!Number.isFinite(n)) {
    throw new UnprintableExpressionError(`the number ${n} has no literal form`)
  }
  if (Object.is(n, -0)) return '-0'
  return String(n)
}

export const printPropertyKey = (key: string): string =>
  IDENTIFIER.test(key) ? key : quoteString(key)

/** A JSON value as a TypeScript literal (context defaults, option values). */
export const printJsonValue = (value: unknown): string => {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return quoteString(value)
  if (typeof value === 'number') return printNumber(value)
  if (typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[${value.map(printJsonValue).join(', ')}]`
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '{}'
    return `{ ${entries
      .map(([k, v]) => `${printPropertyKey(k)}: ${printJsonValue(v)}`)
      .join(', ')} }`
  }
  throw new UnprintableExpressionError(`cannot print a ${typeof value} value`)
}

const requireName = (name: unknown, what: string): string => {
  if (typeof name !== 'string' || !isIdentifier(name)) {
    throw new UnprintableExpressionError(
      `${what} '${String(name)}' is not a valid identifier`
    )
  }
  return name
}

const printPathElement = (key: unknown): string => {
  if (typeof key === 'number') return `[${printNumber(key)}]`
  if (typeof key === 'string')
    return IDENTIFIER.test(key) ? `.${key}` : `[${quoteString(key)}]`
  throw new UnprintableExpressionError(
    'a path element must be a string or number'
  )
}

export const printPropertyPath = (keys: (string | number)[]): string =>
  keys.map(printPathElement).join('')

const isNegativeLiteral = (tree: unknown): boolean =>
  typeof tree === 'number' && (tree < 0 || Object.is(tree, -0))

/** Prints `tree`; the result binds at least as tightly as `minPrec`. */
export const printExpression = (
  tree: unknown,
  options: PrintExpressionOptions,
  minPrec = 0
): string => {
  const { text, prec } = print(tree, options)
  return prec < minPrec ? `(${text})` : text
}

interface Printed {
  text: string
  prec: number
}

const print = (tree: unknown, options: PrintExpressionOptions): Printed => {
  if (tree === null) return { text: 'null', prec: PREC.primary }
  if (typeof tree === 'string')
    return { text: quoteString(tree), prec: PREC.primary }
  if (typeof tree === 'boolean')
    return { text: String(tree), prec: PREC.primary }
  if (typeof tree === 'number') {
    return {
      text: printNumber(tree),
      prec: isNegativeLiteral(tree) ? PREC.unary : PREC.primary,
    }
  }
  if (!isNode(tree)) {
    throw new UnprintableExpressionError(
      `an object is not an expression: ${JSON.stringify(tree)}`
    )
  }
  const [op, ...args] = tree
  const sub = (t: unknown, min = 0) => printExpression(t, options, min)

  if (typeof op !== 'string') {
    throw new UnprintableExpressionError(
      `unknown expression operator ${JSON.stringify(op)}`
    )
  }

  if (op === 'undef') return { text: 'undefined', prec: PREC.primary }

  if (REFS.has(op)) {
    let root: string
    let path: unknown[]
    if (op === 'data') {
      root = options.dataName
      path = args
    } else {
      root = requireName(args[0], `the ${op} name`)
      if (op === 'wire' && WIRE_VALUES.has(root) && options.wireObject) {
        root = `${options.wireObject}.${root}`
      } else if (op === 'wire' && !options.wireNames?.includes(root)) {
        throw new UnprintableExpressionError(
          `the wire property '${root}' has no source form here`
        )
      }
      path = args.slice(1)
    }
    return {
      text: root + path.map(printPathElement).join(''),
      prec: PREC.member,
    }
  }

  if (op === 'get' || op === 'get?') {
    const [base, key] = args
    const baseText = sub(base, PREC.member)
    const optional = op === 'get?'
    let access: string
    if (typeof key === 'string' && IDENTIFIER.test(key)) {
      access = `${optional ? '?.' : '.'}${key}`
    } else if (typeof key === 'string' || typeof key === 'number') {
      access = `${optional ? '?.' : ''}[${sub(key)}]`
    } else {
      access = `${optional ? '?.' : ''}[${sub(key)}]`
    }
    const needsParens = typeof base === 'number' && !isNegativeLiteral(base)
    return {
      text: (needsParens ? `(${baseText})` : baseText) + access,
      prec: PREC.member,
    }
  }

  if (op === '!') {
    return { text: `!${sub(args[0], PREC.unary)}`, prec: PREC.unary }
  }
  if (op === 'neg' || op === 'pos') {
    const sign = op === 'neg' ? '-' : '+'
    const operand = args[0]
    const operandText = sub(operand, PREC.unary)
    const clash =
      isNegativeLiteral(operand) ||
      (isNode(operand) && (operand[0] === 'neg' || operand[0] === 'pos'))
    return {
      text: `${sign}${clash ? `(${operandText})` : operandText}`,
      prec: PREC.unary,
    }
  }

  if (op in BINARY_PREC) {
    const prec = BINARY_PREC[op]!
    const mixesCoalesce = (child: unknown) =>
      op === '??' && isNode(child) && (child[0] === '||' || child[0] === '&&')
    const clarify = (child: unknown) =>
      mixesCoalesce(child) ||
      (op === '||' && isNode(child) && child[0] === '&&')
    const left = clarify(args[0]) ? `(${sub(args[0])})` : sub(args[0], prec)
    const right = clarify(args[1])
      ? `(${sub(args[1])})`
      : sub(args[1], prec + 1)
    return { text: `${left} ${op} ${right}`, prec }
  }

  if (op === '?:') {
    return {
      text: `${sub(args[0], PREC.coalesce)} ? ${sub(args[1], PREC.coalesce)} : ${sub(args[2], PREC.ternary)}`,
      prec: PREC.ternary,
    }
  }

  if (op === 'tpl') {
    let out = ''
    args.forEach((part, i) => {
      out += i % 2 === 0 ? templatePart(String(part)) : `\${${sub(part)}}`
    })
    return { text: `\`${out}\``, prec: PREC.primary }
  }

  if (op === 'arr') {
    const items = args.map((el) =>
      isNode(el) && el[0] === '...'
        ? `...${sub(el[1], PREC.ternary)}`
        : sub(el, PREC.ternary)
    )
    return { text: `[${items.join(', ')}]`, prec: PREC.primary }
  }

  if (op === 'obj') {
    if (args.length === 0) return { text: '{}', prec: PREC.primary }
    const entries = args.map((entry) => {
      if (!isNode(entry)) {
        throw new UnprintableExpressionError('an object entry must be a pair')
      }
      const [key, value] = entry
      if (key === '...') return `...${sub(value, PREC.ternary)}`
      const valueText = sub(value, PREC.ternary)
      const namesItself =
        isNode(value) &&
        value.length === 2 &&
        (value[0] === 'state' || value[0] === 'step' || value[0] === 'item') &&
        value[1] === key
      if (typeof key === 'string' && isIdentifier(key) && namesItself) {
        return key
      }
      return `${printPropertyKey(String(key))}: ${valueText}`
    })
    return { text: `{ ${entries.join(', ')} }`, prec: PREC.primary }
  }

  if (op === 'call') {
    const [method, target, ...rest] = args
    if (typeof method !== 'string' || !IDENTIFIER.test(method)) {
      throw new UnprintableExpressionError(
        `the method '${String(method)}' is not a name`
      )
    }
    const name = method
    const targetText = sub(target, PREC.member)
    const targetParens =
      typeof target === 'number' && !isNegativeLiteral(target)
    const argTexts = rest.map((a) => printArgument(a, options))
    return {
      text: `${targetParens ? `(${targetText})` : targetText}.${name}(${argTexts.join(', ')})`,
      prec: PREC.member,
    }
  }

  if (op === 'fn') {
    const [name, ...rest] = args
    if (typeof name !== 'string') {
      throw new UnprintableExpressionError('a function call needs a name')
    }
    return {
      text: `${name}(${rest.map((a) => printArgument(a, options)).join(', ')})`,
      prec: PREC.member,
    }
  }

  if (op === 'lambda') {
    return { text: printLambda(tree, options), prec: PREC.lambda }
  }

  if (op === 'assoc') {
    throw new UnprintableExpressionError(
      'an assoc is only printable as the target of an assignment'
    )
  }

  throw new UnprintableExpressionError(`unknown expression operator '${op}'`)
}

const printArgument = (
  tree: unknown,
  options: PrintExpressionOptions
): string =>
  isNode(tree) && tree[0] === 'lambda'
    ? printLambda(tree, options)
    : printExpression(tree, options, PREC.ternary)

export const printLambda = (
  tree: unknown,
  options: PrintExpressionOptions
): string => {
  if (!isNode(tree) || tree[0] !== 'lambda') {
    throw new UnprintableExpressionError('expected a lambda')
  }
  const [, params, body] = tree as [string, unknown, unknown]
  if (!isNode(params)) {
    throw new UnprintableExpressionError('a lambda needs a parameter list')
  }
  const names = params.map((p) => requireName(p, 'the lambda parameter'))
  const bodyText = printExpression(body, options, PREC.ternary)
  return `(${names.join(', ')}) => ${bodyText.startsWith('{') ? `(${bodyText})` : bodyText}`
}

/**
 * Prints an `assoc` rewrite (`["assoc", ["state", x], ["a", "b"], value]`) as
 * the assignment `x.a.b = value`, or undefined when `tree` is not one for
 * variable `variable`.
 */
export const printAssocAssignment = (
  tree: unknown,
  variable: string,
  options: PrintExpressionOptions
): string | undefined => {
  if (!isNode(tree) || tree[0] !== 'assoc') return undefined
  const [, target, path, value] = tree as [string, unknown, unknown, unknown]
  if (
    !isNode(target) ||
    target.length !== 2 ||
    target[0] !== 'state' ||
    target[1] !== variable ||
    !isNode(path)
  ) {
    throw new UnprintableExpressionError(
      `an assoc on ${JSON.stringify(target)} does not rewrite '${variable}'`
    )
  }
  return `${variable}${path.map(printPathElement).join('')} = ${printExpression(value, options)}`
}
