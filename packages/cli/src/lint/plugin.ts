/**
 * The lint rules Pikku ships to apps, loaded through
 * `plugins = ["@pikku/cli/lint"]` under `[lint]` in the app's bunfig.toml.
 */
import { exportConstArrow, functionSpacing } from './function-style.js'
import { noIdleOwnPart, noOwnLook, noRawControl } from './component-rules.js'

type Node = { type: string; range: [number, number]; [key: string]: any }

/** Whether `node` reads the variable `name` or awaits, either of which an error arrow cannot do. */
const needsRow = (node: unknown, name: string): boolean => {
  if (Array.isArray(node)) return node.some((n) => needsRow(n, name))
  if (!node || typeof (node as Node).type !== 'string') return false
  const n = node as Node
  if (n.type === 'AwaitExpression') return true
  if (n.type === 'Identifier') return n.name === name
  return Object.entries(n).some(([key, child]) => {
    if (key === 'parent') return false
    if (key === 'property' && n.type === 'MemberExpression' && !n.computed)
      return false
    if (key === 'key' && n.type === 'Property' && !n.computed) return false
    return needsRow(child, name)
  })
}

/** `!name`, `name === undefined` or `name == null`. */
const isMissingTest = (test: Node, name: string): boolean => {
  const isName = (n: Node) => n.type === 'Identifier' && n.name === name
  if (test.type === 'UnaryExpression') {
    return test.operator === '!' && isName(test.argument)
  }
  if (test.type !== 'BinaryExpression' || !isName(test.left)) return false
  const { right, operator } = test
  const isUndefined = right.type === 'Identifier' && right.name === 'undefined'
  const isNull = right.type === 'Literal' && right.value === null
  if (operator === '===') return isUndefined
  return operator === '==' && (isUndefined || isNull)
}

const thrownBy = (node: Node): Node | undefined => {
  if (node.type === 'ThrowStatement') return node.argument
  if (node.type === 'BlockStatement' && node.body.length === 1) {
    return thrownBy(node.body[0])
  }
  return undefined
}

/** `const x = await query.executeTakeFirst()` gives `x`. */
const takenRow = (statement: Node): string | undefined => {
  if (statement.type !== 'VariableDeclaration') return undefined
  const last = statement.declarations.at(-1)
  if (last?.id.type !== 'Identifier' || last.init?.type !== 'AwaitExpression') {
    return undefined
  }
  const call = last.init.argument
  if (
    call.type !== 'CallExpression' ||
    call.arguments.length > 0 ||
    call.callee.type !== 'MemberExpression' ||
    call.callee.property.name !== 'executeTakeFirst'
  ) {
    return undefined
  }
  return last.id.name
}

const preferExecuteTakeFirstOrThrow = {
  meta: {
    type: 'suggestion' as const,
    docs: {
      description:
        'Require executeTakeFirstOrThrow instead of executeTakeFirst followed by a throw.',
    },
  },
  create(context: any) {
    const source = context.sourceCode
    const check = (statements: Node[]) => {
      for (let i = 1; i < statements.length; i++) {
        const declaration = statements[i - 1]!
        const guard = statements[i]!
        if (guard.type !== 'IfStatement' || guard.alternate) continue
        const row = takenRow(declaration)
        if (!row || !isMissingTest(guard.test, row)) continue
        const error = thrownBy(guard.consequent)
        if (!error || needsRow(error, row)) continue

        context.report({
          node: guard,
          message: `Use \`.executeTakeFirstOrThrow(() => ${source.getText(error).replace(/\s+/g, ' ')})\` instead of checking \`${row}\` after \`.executeTakeFirst()\`.`,
        })
      }
    }
    return {
      Program: (node: Node) => check(node.body),
      BlockStatement: (node: Node) => check(node.body),
      StaticBlock: (node: Node) => check(node.body),
      SwitchCase: (node: Node) => check(node.consequent),
    }
  },
}

/**
 * The only wrapper the runner always refuses without a session, even with
 * `auth: false`. A list or subscribe function can be public.
 */
const SESSION_WRAPPER = 'pikkuFunc'

/** Wrappers whose throw reaches a caller. */
const CALLED_WRAPPERS = new Set([
  SESSION_WRAPPER,
  'pikkuListFunc',
  'pikkuSubscribeFunc',
  'pikkuSessionlessFunc',
])

/** `pikkuX(fn)` or `pikkuX({ func: fn })` gives `pikkuX` for `fn`. */
const wrapperOf = (fn: Node): string | undefined => {
  let value = fn
  if (value.parent?.type === 'Property' && value.parent.key.name === 'func') {
    value = value.parent.parent
  }
  const call = value.parent
  return call?.type === 'CallExpression' && call.arguments[0] === value
    ? call.callee.name
    : undefined
}

/** Whether `node` is written inside the handler of a called function. */
const inHandler = (node: Node): boolean => {
  for (let at = node.parent; at; at = at.parent) {
    if (
      (at.type === 'ArrowFunctionExpression' ||
        at.type === 'FunctionExpression') &&
      CALLED_WRAPPERS.has(wrapperOf(at) ?? '')
    ) {
      return true
    }
  }
  return false
}

/** Whether `node` is the promise of `node.catch(...)`. */
const hasCatchCall = (node: Node): boolean =>
  node.parent?.type === 'MemberExpression' &&
  node.parent.object === node &&
  node.parent.property.name === 'catch' &&
  node.parent.parent?.type === 'CallExpression' &&
  node.parent.parent.callee === node.parent

/** Whether a `catch` around `node` handles it before it leaves the function. */
const isCaught = (node: Node): boolean => {
  for (let at = node; at.parent; at = at.parent) {
    if (hasCatchCall(at)) return true
    if (
      at.parent.type === 'TryStatement' &&
      at.parent.block === at &&
      at.parent.handler
    ) {
      return true
    }
  }
  return false
}

/** Whether `def` is a parameter whose pattern is the handler's third, the wire. */
const isWireParameter = (def: any, pattern: Node): boolean =>
  def?.type === 'Parameter' &&
  def.node.params[2] === pattern &&
  wrapperOf(def.node) === SESSION_WRAPPER

/** Whether `session` at `node` is the one on the wire of a session function. */
const isWireSession = (source: any, node: Node): boolean => {
  const variable = lookUp(source, node, 'session')
  const def = variable?.defs[0]
  const property = def?.name.parent
  if (property?.type !== 'Property' || property.key.name !== 'session') {
    return false
  }
  if (variable.references.some((r: any) => r.isWrite() && !r.init)) return false
  // `(services, data, { session })`
  if (def.type === 'Parameter') return isWireParameter(def, property.parent)
  // `const { session } = wire`
  const declarator = def.node
  if (
    declarator?.id !== property.parent ||
    declarator.init?.type !== 'Identifier'
  ) {
    return false
  }
  const wire = lookUp(source, declarator, declarator.init.name)?.defs[0]
  return isWireParameter(wire, wire?.name)
}

/** The variable `name` means at `node`. */
const lookUp = (source: any, node: Node, name: string): any => {
  for (let scope = source.getScope(node); scope; scope = scope.upper) {
    const found = scope.set.get(name)
    if (found) return found
  }
  return undefined
}

/** Thrown here, or made by the factory handed to `executeTakeFirstOrThrow`. */
const isThrown = (node: Node): boolean => {
  const { parent } = node
  if (
    parent?.type === 'TSAsExpression' ||
    (parent?.type === 'ConditionalExpression' && parent.test !== node)
  ) {
    return isThrown(parent)
  }
  if (parent?.type === 'ThrowStatement') return true
  return (
    parent?.type === 'ArrowFunctionExpression' &&
    parent.body === node &&
    parent.parent?.type === 'CallExpression' &&
    parent.parent.callee.property?.name === 'executeTakeFirstOrThrow'
  )
}

/** Whether `name` at `node` is a value the file declares or imports. */
const isOwnClass = (source: any, node: Node, name: string): boolean =>
  !!lookUp(source, node, name)?.defs.some((def: any) => def.type !== 'Type')

const noThrown = (name: string, description: string, message: string) => ({
  meta: { type: 'problem' as const, docs: { description } },
  create(context: any) {
    const check = (node: Node) => {
      if (
        node.callee.name === name &&
        isThrown(node) &&
        !(name === 'Error' && isOwnClass(context.sourceCode, node, name)) &&
        !isCaught(node) &&
        inHandler(node)
      ) {
        context.report({ node, message })
      }
    }
    return { NewExpression: check, CallExpression: check }
  },
})

const noPlainError = noThrown(
  'Error',
  'Disallow throwing a bare Error from a function.',
  'A bare `Error` carries no status, so a caller gets a 500. Throw a typed error from `#pikku/error`: `NotFoundError`, `ConflictError` or `BadRequestError` for the caller’s mistake, `ServiceUnavailableError`, `BadGatewayError` or `InternalServerError` for the server’s.'
)

const noForbiddenInFunction = noThrown(
  'ForbiddenError',
  'Require authorization in `permissions`, not in the function body.',
  'Authorization belongs in `permissions`, not the function body. A permission may throw its own `ForbiddenError` with a message. For a check that cannot run before the function, disable this rule on the line with a reason.'
)

const noSessionGuard = {
  meta: {
    type: 'problem' as const,
    docs: {
      description:
        'Disallow `if (!session) throw` where the runner already requires a session.',
    },
  },
  create(context: any) {
    return {
      IfStatement(node: Node) {
        if (
          isMissingTest(node.test, 'session') &&
          thrownBy(node.consequent) &&
          isWireSession(context.sourceCode, node)
        ) {
          context.report({
            node,
            message:
              'This function never runs without a session, so the check can go. Use `pikkuSessionlessFunc` if it should.',
          })
        }
      },
    }
  },
}

/** Fixed text, numbers, booleans, and objects and arrays of them: nothing worked out. */
const isFixed = (node: Node): boolean => {
  if (node.type === 'Literal') return true
  if (node.type === 'ArrayExpression') {
    return node.elements.every((e: Node) => e && isFixed(e))
  }
  return (
    node.type === 'ObjectExpression' &&
    node.properties.every(
      (p: Node) => p.type === 'Property' && isFixed(p.value)
    )
  )
}

/** The single value a handler gives back, when returning it is all it does. */
const onlyReturns = (fn: Node): Node | undefined => {
  if (fn.body.type !== 'BlockStatement') return fn.body
  const [only, ...rest] = fn.body.body
  return rest.length === 0 && only?.type === 'ReturnStatement'
    ? only.argument
    : undefined
}

const noCardOnlyFunction = {
  meta: {
    type: 'problem' as const,
    docs: {
      description:
        'Disallow a function that only sets the state of the panel it was pressed on.',
    },
  },
  create(context: any) {
    const check = (fn: Node) => {
      if (fn.params.length > 0 || !CALLED_WRAPPERS.has(wrapperOf(fn) ?? '')) {
        return
      }
      const result = onlyReturns(fn)
      if (
        result?.type === 'ObjectExpression' &&
        result.properties.some((p: Node) => p.key?.name === '$state') &&
        isFixed(result)
      ) {
        context.report({
          node: fn,
          message:
            'This function only sets the state of a panel, so it costs a request for nothing. Delete it and put `state` on the action in `definePlugin`: `{ state: {}, label }`.',
        })
      }
    }
    return { ArrowFunctionExpression: check, FunctionExpression: check }
  },
}

export default {
  meta: { name: 'pikku' },
  rules: {
    'prefer-execute-take-first-or-throw': preferExecuteTakeFirstOrThrow,
    'no-plain-error': noPlainError,
    'no-forbidden-in-function': noForbiddenInFunction,
    'no-session-guard': noSessionGuard,
    'no-card-only-function': noCardOnlyFunction,
    'export-const-arrow': exportConstArrow,
    'function-spacing': functionSpacing,
    'no-raw-control': noRawControl,
    'no-own-look': noOwnLook,
    'no-idle-own-part': noIdleOwnPart,
  },
}
