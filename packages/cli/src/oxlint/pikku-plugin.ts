/**
 * The oxlint rules Pikku ships to apps, loaded through
 * `"jsPlugins": ["@pikku/cli/oxlint"]` in the app's oxlint config.
 */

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

/** Wrappers the runner always refuses without a session, even with \`auth: false\`. */
const SESSION_WRAPPERS = new Set([
  'pikkuFunc',
  'pikkuListFunc',
  'pikkuSubscribeFunc',
])

/** Wrappers whose throw reaches a caller. */
const CALLED_WRAPPERS = new Set([...SESSION_WRAPPERS, 'pikkuSessionlessFunc'])

/** \`pikkuX(fn)\` or \`pikkuX({ func: fn })\` gives \`pikkuX\` for \`fn\`. */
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

/** Whether \`node\` is written inside the handler of one of \`wrappers\`. */
const inHandler = (node: Node, wrappers: Set<string>): boolean => {
  for (let at = node.parent; at; at = at.parent) {
    if (
      (at.type === 'ArrowFunctionExpression' ||
        at.type === 'FunctionExpression') &&
      wrappers.has(wrapperOf(at) ?? '')
    ) {
      return true
    }
  }
  return false
}

/** Thrown here, or made by the factory handed to \`executeTakeFirstOrThrow\`. */
const isThrown = (node: Node): boolean => {
  const { parent } = node
  if (parent?.type === 'ThrowStatement') return true
  return (
    parent?.type === 'ArrowFunctionExpression' &&
    parent.body === node &&
    parent.parent?.type === 'CallExpression' &&
    parent.parent.callee.property?.name === 'executeTakeFirstOrThrow'
  )
}

const noThrown = (name: string, description: string, message: string) => ({
  meta: { type: 'problem' as const, docs: { description } },
  create(context: any) {
    const check = (node: Node) => {
      if (
        node.callee.name === name &&
        isThrown(node) &&
        inHandler(node, CALLED_WRAPPERS)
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
  'A bare `Error` reaches the caller as a 500. Throw a typed error from `#pikku/error`, such as `NotFoundError`, `ConflictError` or `BadRequestError`.'
)

const noForbiddenInFunction = noThrown(
  'ForbiddenError',
  'Require authorization in `permissions`, not in the function body.',
  'Authorization belongs in `permissions`, not the function body. For a check that cannot run before the function, disable this rule on the line with a reason.'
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
          inHandler(node, SESSION_WRAPPERS)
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

export default {
  meta: { name: 'pikku' },
  rules: {
    'prefer-execute-take-first-or-throw': preferExecuteTakeFirstOrThrow,
    'no-plain-error': noPlainError,
    'no-forbidden-in-function': noForbiddenInFunction,
    'no-session-guard': noSessionGuard,
  },
}
