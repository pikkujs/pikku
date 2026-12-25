import { Lang, parse, type SgNode } from '@ast-grep/napi'
import { moveExports } from './move-exports.js'
import { moveModules } from './move-modules.js'
import type { Codemod } from './types.js'
import { isPikkuWire, pikkuWireParameter } from './wire-parameter.js'

const id = 'declarative-flow'
const description = 'Declarative workflows use pikkuFlow and wire.flow'
export const flowPackageMove = {
  from: '@pikku/addon-graph',
  to: '@pikku/addon-flow',
}
const modules = moveModules(id, description, {
  [flowPackageMove.from]: flowPackageMove.to,
})
const names = {
  pikkuWorkflowGraph: 'pikkuFlow',
  PikkuWorkflowGraphConfig: 'PikkuFlowConfig',
  PikkuWorkflowGraphResult: 'PikkuFlowResult',
  GraphNodeConfig: 'FlowNodeConfig',
  createGraph: 'defineFlowNodes',
}
const renamed = moveExports(
  id,
  description,
  [
    '@pikku/core/workflow',
    '#pikku/workflow',
    '#pikku/workflow/pikku-workflow-types.gen.js',
  ].flatMap((module) =>
    Object.entries(names).map(([name, next]) => ({
      module,
      name,
      to: { name: next },
    }))
  )
)

const field = (object: SgNode, name: string) =>
  object
    .children()
    .find((pair) => pair.field('key')?.text() === name)
    ?.field('value')

export const declarativeFlow: Codemod = {
  id,
  description,
  transform(source, file) {
    if (!/graph/i.test(source) || !source.includes('pikku/')) return source
    const updated = modules.transform(renamed.transform(source, file), file)
    const root = parse(
      file.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript,
      updated
    ).root()
    const edits: ReturnType<SgNode['replace']>[] = []
    const calls = new Map<string, string>()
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
        if (!name) continue
        const local = spec.field('alias')?.text() ?? name
        calls.set(local, name)
        if (/^pikku\w*(Func|Middleware)$/.test(name)) callbacks.add(local)
      }
    }
    const renameString = (
      node: SgNode | null | undefined,
      from: string,
      to: string
    ) => {
      if (node?.kind() === 'string' && node.text().slice(1, -1) === from)
        edits.push(node.replace(node.text().replace(from, to)))
    }
    const renameRpc = (node: SgNode | null | undefined) => {
      if (
        node?.kind() === 'string' &&
        node.text().slice(1).startsWith('graph:')
      )
        edits.push(node.replace(node.text().replace('graph:', 'flow:')))
    }
    for (const call of root.findAll({ rule: { kind: 'call_expression' } })) {
      const name = calls.get(call.field('function')?.text() ?? '')
      const arg = call
        .field('arguments')
        ?.children()
        .find((n) => n.isNamed())
      if (!arg) continue
      if (name === 'ref') renameRpc(arg)
      if (arg.kind() !== 'object') continue
      if (name === 'wireAddon') {
        const pkg = field(arg, 'package')
        if (pkg?.text().slice(1, -1) !== flowPackageMove.from) continue
        renameString(pkg, flowPackageMove.from, flowPackageMove.to)
        renameString(field(arg, 'name'), 'graph', 'flow')
      }
      if (name === 'pikkuFlow') {
        for (const pair of field(arg, 'nodes')?.children() ?? [])
          renameRpc(pair.field('value'))
      }
    }
    for (const node of root.findAll({ rule: { kind: 'member_expression' } })) {
      const key = node.field('property')
      if (key?.text() === 'graph' && isPikkuWire(node, callbacks)) {
        edits.push(key.replace('flow'))
      }
      if (key?.text() !== 'graphName') continue
      const object = node.field('object')
      const receiver =
        object?.kind() === 'non_null_expression' ? object.children()[0] : object
      if (!receiver) continue
      if (
        receiver.field('property')?.text() === 'graph' &&
        isPikkuWire(receiver, callbacks)
      ) {
        edits.push(key.replace('flowName'))
        continue
      }
      const pattern = pikkuWireParameter(node, callbacks)
      if (pattern?.kind() !== 'object_pattern') continue
      const local =
        field(pattern, 'graph') ??
        pattern.children().find((entry) => entry.text() === 'graph')
      if (local?.text() === receiver.text()) edits.push(key.replace('flowName'))
    }
    for (const pattern of root.findAll({ rule: { kind: 'object_pattern' } })) {
      if (pikkuWireParameter(pattern, callbacks)?.id() !== pattern.id())
        continue
      for (const entry of pattern.children()) {
        if (entry.text() === 'graph') edits.push(entry.replace('flow: graph'))
        const key = entry.field('key')
        if (key?.text() === 'graph') edits.push(key.replace('flow'))
      }
    }
    return edits.length ? root.commitEdits(edits) : updated
  },
}
