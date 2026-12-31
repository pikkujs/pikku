import { runCodemods } from './run-codemods.js'

/** `pikku all` writes these again, so what an older one wrote is not the user's to fix. */
const GENERATED = /\.gen(\.d)?\.tsx?$/

/**
 * Refuses to generate over source a codemod would still rewrite: those imports
 * no longer resolve, and codegen would fail on them later without saying why.
 */
export const assertNoPendingCodemods = async (config: {
  rootDir: string
  sourceDirs: string[]
  ignoreFiles?: string[]
}): Promise<void> => {
  const pending = (
    await runCodemods({
      rootDir: config.rootDir,
      sourceDirs: config.sourceDirs,
      ignoreFiles: config.ignoreFiles,
      write: false,
    })
  ).filter(({ file }) => !GENERATED.test(file))
  if (pending.length === 0) return
  throw new Error(
    `These files import something Pikku has since moved or renamed:\n${pending
      .map(({ file, codemods }) => `  ${file} (${codemods.join(', ')})`)
      .join('\n')}\nRun \`pikku update --update\` to rewrite them.`
  )
}
