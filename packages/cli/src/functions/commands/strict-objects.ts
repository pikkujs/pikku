import { pikkuSessionlessFunc } from '#pikku/function'
import { runCodemods, type CodemodChange } from '../../codemods/run-codemods.js'
import { strictObjects } from '../../codemods/strict-objects.js'

export type StrictObjectsInput = { write?: boolean }
export type StrictObjectsResult = {
  written: boolean
  changes: CodemodChange[]
}

export const pikkuStrictObjects = pikkuSessionlessFunc<
  StrictObjectsInput,
  StrictObjectsResult
>({
  func: async ({ config }, input) => {
    const written = input?.write === true
    const changes = await runCodemods({
      rootDir: config.rootDir,
      sourceDirs: config.sourceDirs,
      ignoreFiles: config.ignoreFiles,
      write: written,
      codemods: [strictObjects],
    })
    return { written, changes }
  },
})

export const renderStrictObjects = (
  _services: unknown,
  { written, changes }: StrictObjectsResult
): void => {
  if (changes.length === 0) {
    console.log('Every exported input schema already uses z.strictObject.')
    return
  }
  for (const { file } of changes)
    console.log(`${written ? 'rewrote' : 'would rewrite'} ${file}`)
  if (!written) console.log('\nRun again with --write to rewrite them.')
}
