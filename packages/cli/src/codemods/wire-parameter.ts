import type { SgNode } from '@ast-grep/napi'

// Restrict wire properties to the parameter of a Pikku callback. Projects may
// also have an unrelated object named wire with a property of its own.
export const pikkuWireParameter = (node: SgNode, callbacks: Set<string>) => {
  const fn = node.ancestors().find((parent) => parent.field('parameters'))
  const parameters = fn
    ?.field('parameters')
    ?.children()
    .filter((param) => param.isNamed())
  if (!fn || !parameters) return undefined
  const caller = fn
    .ancestors()
    .find((parent) => parent.kind() === 'call_expression')
  const name = caller?.field('function')?.text()
  if (!name || !callbacks.has(name)) return undefined
  const position = name.endsWith('Middleware') ? 1 : 2
  return parameters[position]?.field('pattern')
}

export const isPikkuWire = (node: SgNode, callbacks: Set<string>) =>
  pikkuWireParameter(node, callbacks)?.text() === node.field('object')?.text()
