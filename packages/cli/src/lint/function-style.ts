type Node = { type: string; range: [number, number]; [key: string]: any }

const unwrap = (node: Node | undefined) => {
  while (
    node?.type === 'TSAsExpression' ||
    node?.type === 'TSSatisfiesExpression' ||
    node?.type === 'TSNonNullExpression'
  ) {
    node = node.expression
  }
  return node
}

const isFunction = (node?: Node) =>
  node?.type === 'ArrowFunctionExpression' ||
  node?.type === 'FunctionExpression'

// Overloads and generators have no equivalent arrow declaration. Keep the
// conversion manual because moving to a const changes hoisting and 'this'.
export const exportConstArrow = {
  meta: {
    type: 'suggestion' as const,
    docs: { description: 'Declare exported functions as const arrows.' },
  },
  create(context: any) {
    return {
      Program(program: Node) {
        const exported = new Set<string>()
        const overloaded = new Set<string>()
        for (const statement of program.body) {
          if (
            statement.type === 'ExportNamedDeclaration' &&
            !statement.source &&
            statement.exportKind !== 'type'
          ) {
            for (const specifier of statement.specifiers) {
              if (specifier.exportKind !== 'type')
                exported.add(specifier.local.name)
            }
          }
          if (
            statement.type === 'ExportDefaultDeclaration' &&
            statement.declaration.type === 'Identifier'
          ) {
            exported.add(statement.declaration.name)
          }
          const node = statement.declaration ?? statement
          if (node.type === 'TSDeclareFunction' && node.id)
            overloaded.add(node.id.name)
        }

        const report = (node: Node, value = node) =>
          context.report({
            node,
            message: `Use export const ${node.id?.name ?? 'name'} = ${value.async ? 'async ' : ''}() => { … } for an exported function.`,
          })

        for (const statement of program.body) {
          const direct =
            statement.type === 'ExportNamedDeclaration' ||
            statement.type === 'ExportDefaultDeclaration'
          const node = statement.declaration ?? statement
          if (
            node.type === 'FunctionDeclaration' &&
            !node.generator &&
            !overloaded.has(node.id?.name) &&
            (direct || exported.has(node.id?.name))
          ) {
            report(node)
          }
          if (direct && isFunction(node) && !node.generator) report(node)
          if (node.type !== 'VariableDeclaration') continue
          for (const variable of node.declarations) {
            if (!direct && !exported.has(variable.id.name)) continue
            const value = unwrap(variable.init)
            if (
              isFunction(value) &&
              !value?.generator &&
              (node.kind !== 'const' ||
                value?.type !== 'ArrowFunctionExpression')
            )
              report(variable, value)
          }
        }
      },
    }
  },
}

const hasFunction = (value?: Node): boolean => {
  const node = unwrap(value)
  if (node?.type === 'AwaitExpression') return hasFunction(node.argument)
  if (node?.type === 'CallExpression') {
    return node.arguments.some((arg: Node) => isFunction(unwrap(arg)))
  }
  return isFunction(node)
}

const functionStatement = (statement: Node) => {
  const node = statement.declaration ?? statement
  switch (node.type) {
    case 'MethodDefinition':
      return !!node.value.body
    case 'FunctionDeclaration':
      return true
    case 'VariableDeclaration':
      return node.declarations.some((d: Node) => hasFunction(d.init))
    case 'ExpressionStatement':
      return hasFunction(node.expression)
    case 'PropertyDefinition':
      return hasFunction(node.value)
    default:
      return false
  }
}

export const functionSpacing = {
  meta: {
    type: 'layout' as const,
    fixable: 'whitespace' as const,
    docs: {
      description:
        'Separate adjacent functions and callback steps with a blank line.',
    },
  },
  create(context: any) {
    const { text } = context.sourceCode
    const check = ({ body }: Node) => {
      let previous: Node | undefined
      for (const current of body) {
        if (!functionStatement(current)) {
          previous = undefined
          continue
        }
        if (previous) {
          const start = previous.range[1]
          const gap = text.slice(start, current.range[0])
          if (!/\n[ \t]*\r?\n/.test(gap)) {
            context.report({
              node: current,
              message:
                'Leave a blank line between functions or callback steps.',
              fix(fixer: any) {
                const newline = text.includes('\r\n') ? '\r\n' : '\n'
                const line = gap.indexOf('\n')
                if (line >= 0)
                  return fixer.insertTextAfterRange(
                    [start, start + line + 1],
                    newline
                  )
                if (gap.trim()) return null
                return fixer.insertTextBefore(current, newline + newline)
              },
            })
          }
        }
        previous = current
      }
    }
    return { Program: check, BlockStatement: check, ClassBody: check }
  },
}
