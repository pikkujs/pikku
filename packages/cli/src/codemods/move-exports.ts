import { Lang, parse, type SgNode } from '@ast-grep/napi'
import type { Codemod } from './types.js'

/** Where an export of `module` went, and what it is now called. */
export type ExportMove = {
  module: string
  name: string
  to: { module?: string; name?: string }
}

type Specifier = { name: string; alias?: string; type: boolean }

const specifiersOf = (statement: SgNode): Specifier[] =>
  statement
    .findAll({
      rule: {
        any: [{ kind: 'import_specifier' }, { kind: 'export_specifier' }],
      },
    })
    .map((node) => ({
      name: node.field('name')!.text(),
      alias: node.field('alias')?.text(),
      type: /^type\s/.test(node.text()),
    }))

const spell = (spec: Specifier, whole: boolean) =>
  `${spec.type && !whole ? 'type ' : ''}${spec.name}${spec.alias ? ` as ${spec.alias}` : ''}`

/**
 * A codemod for exports that moved to another module, or were renamed, or both.
 * An import or an export-from is split: what stays keeps its statement, and what
 * moved gets one statement per new module. A renamed import also renames its
 * uses in the file, since the local name was the old one. Namespace and default
 * imports are never touched.
 */
export const moveExports = (
  id: string,
  description: string,
  moves: ExportMove[]
): Codemod => ({
  id,
  description,
  transform: (source, file) => {
    // Most files name none of these modules: skip the parse for them.
    if (!moves.some((move) => source.includes(move.module))) return source
    const root = parse(
      file.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript,
      source
    ).root()
    const edits: ReturnType<SgNode['replace']>[] = []
    const renamed = new Map<string, string>()

    const statements = root.findAll({
      rule: {
        any: [{ kind: 'import_statement' }, { kind: 'export_statement' }],
        has: { field: 'source', kind: 'string' },
      },
    })
    for (const statement of statements) {
      const from = statement.field('source')!
      const module = from.text().slice(1, -1)
      if (!moves.some((move) => move.module === module)) continue
      const keyword =
        statement.kind() === 'import_statement' ? 'import' : 'export'
      const whole = new RegExp(`^${keyword}\\s+type\\b`).test(statement.text())
      const quote = from.text()[0]!
      const semicolon = statement.text().trimEnd().endsWith(';') ? ';' : ''

      const groups = new Map<string, string[]>()
      let changed = false
      for (const spec of specifiersOf(statement)) {
        const move = moves.find(
          (m) => m.module === module && m.name === spec.name
        )
        const target = move?.to.module ?? module
        const name = move?.to.name ?? spec.name
        if (move) changed = true
        if (move?.to.name && !spec.alias && keyword === 'import') {
          renamed.set(spec.name, move.to.name)
        }
        const list = groups.get(target) ?? []
        list.push(spell({ ...spec, name }, whole))
        groups.set(target, list)
      }
      if (!changed) continue
      const text = [...groups]
        .sort(([a], [b]) => Number(b === module) - Number(a === module))
        .map(
          ([target, list]) =>
            `${keyword}${whole ? ' type' : ''} { ${list.join(', ')} } from ${quote}${target}${quote}${semicolon}`
        )
        .join('\n')
      edits.push(statement.replace(text))
    }

    if (renamed.size) {
      const inStatement = (node: SgNode) =>
        node.ancestors().some((a) => a.kind() === 'import_statement')
      for (const node of root.findAll({
        rule: { any: [{ kind: 'identifier' }, { kind: 'type_identifier' }] },
      })) {
        const to = renamed.get(node.text())
        if (to && !inStatement(node)) edits.push(node.replace(to))
      }
    }
    return edits.length ? root.commitEdits(edits) : source
  },
})
