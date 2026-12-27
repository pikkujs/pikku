import { existsSync, readFileSync } from 'node:fs'
import { relative, join, posix } from 'node:path'
import type { SgNode } from '@ast-grep/napi'
export type Ref = { module: string; export: string }
type SymbolRef = Ref | { owner: string; module: string; local: string }

export function sourceBindings(
  root: SgNode,
  names: Map<string, Ref>,
  dir: string,
  file: string
) {
  const packageFile = join(dir, 'package.json')
  const owner = existsSync(packageFile)
    ? (JSON.parse(readFileSync(packageFile, 'utf8')).name ?? '.')
    : '.'
  const module = relative(dir, file).replaceAll('\\', '/')
  const exported = new Set<string>()
  for (const statement of children(root)) {
    if (statement.kind() !== 'export_statement') continue
    const declaration = statement.field('declaration')
    if (!declaration) continue
    for (const node of declaration.kind() === 'lexical_declaration'
      ? children(declaration)
      : [declaration]) {
      const name = node.field('name')?.text()
      if (name) exported.add(name)
    }
  }
  return (name: string): SymbolRef => {
    const ref = names.get(name)
    if (ref) {
      if (!ref.module.startsWith('.')) return ref
      return {
        owner,
        module: posix.join(posix.dirname(module), ref.module),
        export: ref.export,
      }
    }
    return exported.has(name)
      ? { owner, module, export: name }
      : { owner, module, local: name }
  }
}

export const children = (node: SgNode) =>
  node.children().filter((c) => c.isNamed() && c.kind() !== 'comment')

function literal(node: SgNode) {
  const text = node.text().slice(1, -1)
  if (text.includes('\\'))
    throw new Error(
      'Use an unescaped string literal in a primitive declaration'
    )
  return text
}

// References stay symbolic. Never import an addon, run its schema or evaluate expressions.
export function read(node: SgNode, ref: (name: string) => SymbolRef): unknown {
  switch (node.kind()) {
    case 'identifier':
    case 'shorthand_property_identifier':
      return ref(node.text())
    case 'string':
      return literal(node)
    case 'number': {
      const value = Number(node.text().replaceAll('_', ''))
      if (!Number.isFinite(value)) throw new Error('Expected a finite number')
      return value
    }
    case 'true':
      return true
    case 'false':
      return false
    case 'null':
      return null
    case 'array':
      return children(node).map((child) => read(child, ref))
    case 'object': {
      const result: Record<string, unknown> = Object.create(null)
      for (const prop of children(node)) {
        const key = prop.kind() === 'pair' ? prop.field('key') : prop
        if (
          !key ||
          ![
            'property_identifier',
            'shorthand_property_identifier',
            'string',
          ].includes(String(key.kind()))
        )
          throw new Error('Expected named primitive properties')
        const name = key.kind() === 'string' ? literal(key) : key.text()
        if (name === '__proto__' || Object.hasOwn(result, name))
          throw new Error(`Invalid or duplicate property ${name}`)
        result[name] = read(prop.field('value') ?? prop, ref)
      }
      return result
    }
    default:
      throw new Error(
        `Expected static primitive data or a reference, received ${node.kind()}`
      )
  }
}

export function imports(root: SgNode) {
  const names = new Map<string, Ref>()
  for (const statement of children(root)) {
    if (
      statement.kind() !== 'import_statement' ||
      statement.children().some((c) => c.kind() === 'type')
    )
      continue
    const source = statement.field('source')
    if (source?.kind() !== 'string') continue
    const module = source.text().slice(1, -1)
    for (const item of statement.findAll({
      rule: { kind: 'import_specifier' },
    })) {
      if (item.children().some((c) => c.kind() === 'type')) continue
      const name = item.field('name')?.text()
      if (name)
        names.set(item.field('alias')?.text() ?? name, { module, export: name })
    }
  }
  return names
}

export function worldMembers(
  definition: SgNode,
  id: string,
  localSystems: ReadonlySet<string>
) {
  const props = children(definition)
  const list = props[0]?.field('value')
  if (
    props.length !== 1 ||
    props[0].field('key')?.text() !== 'systems' ||
    list?.kind() !== 'array'
  )
    throw new Error(`World ${id} requires a literal systems array`)
  const members = new Set<string>()
  for (const node of children(list)) {
    const name = node.text()
    if (node.kind() !== 'identifier' || !localSystems.has(name))
      throw new Error(
        `World ${id} requires a previously exported system in this module: ${name}`
      )
    if (members.has(name))
      throw new Error(`Duplicate system ${name} in world ${id}`)
    members.add(name)
  }
  return [...members]
}
