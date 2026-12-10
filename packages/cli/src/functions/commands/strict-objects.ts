import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import { pikkuSessionlessFunc } from '#pikku/function'
import { strictenSchema } from '../../codemods/strict-objects.js'

export type StrictObjectsInput = { write?: boolean }
export type StrictObjectsResult = {
  written: boolean
  /** Per file, the input schemas that held objects that were not `z.strictObject`. */
  changes: { file: string; schemas: string[] }[]
}

/**
 * Rewrites `z.object` to `z.strictObject` in the input schemas the inspector
 * found holding a non-strict object: it reports the schema's file and exported
 * name, so no name is guessed. A schema it cannot place is left for PKU494.
 */
export const pikkuStrictObjects = pikkuSessionlessFunc<
  StrictObjectsInput,
  StrictObjectsResult
>({
  func: async ({ config, getInspectorState }, input) => {
    const written = input?.write === true
    const state = await getInspectorState(true)
    const byFile = new Map<string, Set<string>>()
    for (const ref of state.schemaLookup.values()) {
      if (!ref.openObjects?.length) continue
      const names = byFile.get(ref.sourceFile) ?? new Set<string>()
      names.add(ref.variableName)
      byFile.set(ref.sourceFile, names)
    }
    const changes: StrictObjectsResult['changes'] = []
    for (const [file, names] of byFile) {
      const original = readFileSync(file, 'utf8')
      let source = original
      for (const name of names) source = strictenSchema(source, name)
      if (source === original) continue
      if (written) writeFileSync(file, source)
      changes.push({
        file: relative(config.rootDir, file),
        schemas: [...names],
      })
    }
    return { written, changes }
  },
})

export const renderStrictObjects = (
  _services: unknown,
  { written, changes }: StrictObjectsResult
): void => {
  if (changes.length === 0) {
    console.log('Every function input already uses z.strictObject.')
    return
  }
  for (const { file, schemas } of changes) {
    console.log(
      `${written ? 'rewrote' : 'would rewrite'} ${file} (${schemas.join(', ')})`
    )
  }
  if (!written) console.log('\nRun again with --write to rewrite them.')
}
