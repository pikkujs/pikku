import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import { strictenSchema } from '../codemods/strict-objects.js'
import type { CodemodChange } from '../codemods/run-codemods.js'

/**
 * The `strict-objects` codemod: `z.object` becomes `z.strictObject` in each
 * function input schema the inspector found holding an object that is not
 * strict. The inspector says which schema (its file and exported name), so no
 * name is guessed. A schema it cannot place is left for PKU494 to report.
 */
export const strictObjectChanges = async (options: {
  rootDir: string
  getInspectorState: (refresh?: boolean) => Promise<{
    schemaLookup: Map<
      string,
      { sourceFile: string; variableName: string; openObjects?: string[] }
    >
  }>
  write: boolean
}): Promise<CodemodChange[]> => {
  const state = await options.getInspectorState(true)
  const byFile = new Map<string, Set<string>>()
  for (const ref of state.schemaLookup.values()) {
    if (!ref.openObjects?.length) continue
    const names = byFile.get(ref.sourceFile) ?? new Set<string>()
    names.add(ref.variableName)
    byFile.set(ref.sourceFile, names)
  }
  const changes: CodemodChange[] = []
  for (const [file, names] of byFile) {
    const original = readFileSync(file, 'utf8')
    let source = original
    for (const name of names) source = strictenSchema(source, name)
    if (source === original) continue
    if (options.write) writeFileSync(file, source)
    changes.push({
      file: relative(options.rootDir, file),
      codemods: ['strict-objects'],
    })
  }
  return changes
}
