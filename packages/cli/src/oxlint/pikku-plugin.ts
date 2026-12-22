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

export default {
  meta: { name: 'pikku' },
  rules: {
    'prefer-execute-take-first-or-throw': preferExecuteTakeFirstOrThrow,
  },
}
