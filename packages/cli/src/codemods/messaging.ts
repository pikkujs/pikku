import { Lang, parse, type SgNode } from '@ast-grep/napi'
import { moveExports } from './move-exports.js'
import { moveModules } from './move-modules.js'
import type { Codemod } from './types.js'

const id = 'wire-messaging'
const description =
  'Messaging wirings and adapters moved from gateway to messaging'
const paths = {
  '@pikku/core/gateway': '@pikku/core/messaging',
  '#pikku/gateway': '#pikku/messaging',
}

const names = {
  wireGateway: 'wireMessaging',
  wireMessagingGateway: 'wireMessaging',
  GatewayAdapter: 'MessagingAdapter',
  GatewayAdapterFactory: 'MessagingAdapterFactory',
  PikkuGatewayAdapterFactory: 'PikkuMessagingAdapterFactory',
  GatewayInboundMessage: 'InboundMessage',
  GatewayOutboundMessage: 'OutboundMessage',
  GatewayTransportType: 'MessagingTransportType',
  GatewayWiring: 'MessagingWiring',
  CoreGateway: 'InboundMessagingWiring',
  GatewaysMeta: 'MessagingMeta',
}
const modules = moveModules(id, description, paths)
const renamed = moveExports(
  id,
  description,
  Object.keys(paths).flatMap((module) =>
    Object.entries(names).map(([name, next]) => ({
      module,
      name,
      to: { name: next },
    }))
  )
)

// Restrict wire properties to the parameter of a Pikku callback. Projects may
// also have an unrelated object named wire with a gateway of its own.
const isPikkuWire = (node: SgNode, callbacks: Set<string>) => {
  const fn = node.ancestors().find((parent) => parent.field('parameters'))
  const parameters = fn
    ?.field('parameters')
    ?.children()
    .filter((param) => param.isNamed())
  if (!fn || !parameters) return false
  const caller = fn
    .ancestors()
    .find((parent) => parent.kind() === 'call_expression')
  const name = caller?.field('function')?.text()
  if (!name || !callbacks.has(name)) return false
  const position = name.endsWith('Middleware') ? 1 : 2
  return (
    parameters[position]?.field('pattern')?.text() ===
    node.field('object')?.text()
  )
}

export const messagingRenamed: Codemod = {
  id,
  description,
  transform(source, file) {
    const updated = modules.transform(renamed.transform(source, file), file)
    if (!updated.includes('gateway') || !updated.includes('pikku/'))
      return updated
    const root = parse(
      file.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript,
      updated
    ).root()
    const callbacks = new Set<string>()
    for (const statement of root.findAll({
      rule: { kind: 'import_statement' },
    })) {
      const path = statement.field('source')?.text().slice(1, -1)
      if (!path?.startsWith('#pikku/') && !path?.startsWith('@pikku/core/'))
        continue
      for (const spec of statement.findAll({
        rule: { kind: 'import_specifier' },
      })) {
        const name = spec.field('name')?.text()
        if (name && /^(wireMessaging|pikku\w*(Func|Middleware))$/.test(name))
          callbacks.add(spec.field('alias')?.text() ?? name)
      }
    }
    const edits = root
      .findAll({ rule: { kind: 'member_expression' } })
      .flatMap((node) => {
        if (
          node.field('property')?.text() !== 'gateway' ||
          !isPikkuWire(node, callbacks)
        )
          return []
        const parent = node.parent()
        const method =
          parent?.kind() === 'member_expression'
            ? parent.field('property')
            : null
        return [
          node.field('property')!.replace('messaging'),
          ...(method?.text() === 'send' ? [method.replace('reply')] : []),
          ...(method?.text() === 'gatewayName' ? [method.replace('name')] : []),
        ]
      })
    return edits.length ? root.commitEdits(edits) : updated
  },
}
