import { Lang, parse } from '@ast-grep/napi'
import type { Codemod } from './types.js'

/**
 * A codemod that points imports at the module a package's exports moved to.
 * Only the module specifier of an import, an export-from or a dynamic import
 * changes; a string that merely looks like one does not.
 */
export const moveModules = (
  id: string,
  description: string,
  moves: Record<string, string>
): Codemod => ({
  id,
  description,
  transform: (source, file) => {
    // Most files name none of these modules: skip the parse for them.
    if (!Object.keys(moves).some((from) => source.includes(from))) return source
    const root = parse(
      file.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript,
      source
    ).root()
    const edits = Object.entries(moves).flatMap(([from, to]) =>
      root
        .findAll({
          rule: {
            kind: 'string_fragment',
            regex: `^${from.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`,
            // The specifier itself, not any string an export happens to hold.
            inside: {
              kind: 'string',
              any: [
                {
                  inside: {
                    field: 'source',
                    any: [
                      { kind: 'import_statement' },
                      { kind: 'export_statement' },
                    ],
                  },
                },
                {
                  inside: {
                    kind: 'arguments',
                    inside: {
                      kind: 'call_expression',
                      has: { field: 'function', kind: 'import' },
                    },
                  },
                },
              ],
            },
          },
        })
        .map((node) => node.replace(to))
    )
    return edits.length ? root.commitEdits(edits) : source
  },
})
