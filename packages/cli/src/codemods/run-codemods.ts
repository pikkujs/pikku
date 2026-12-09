import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import { findSourceFiles } from '../utils/find-source-files.js'
import { codemods as all } from './index.js'
import type { Codemod } from './types.js'

export type CodemodChange = {
  /** Relative to the project root. */
  file: string
  codemods: string[]
}

/** Runs every codemod over the project's source, writing only when `write` is set. */
export const runCodemods = async (options: {
  rootDir: string
  sourceDirs: string[]
  ignoreFiles?: string[]
  write: boolean
  codemods?: Codemod[]
}): Promise<CodemodChange[]> => {
  const files = await findSourceFiles(
    options.rootDir,
    options.sourceDirs,
    options.ignoreFiles ?? [],
    '**/*.{ts,tsx}'
  )
  const changes: CodemodChange[] = []
  for (const file of files) {
    const original = readFileSync(file, 'utf8')
    let source = original
    const applied: string[] = []
    for (const codemod of options.codemods ?? all) {
      const next = codemod.transform(source, file)
      if (next !== source) {
        applied.push(codemod.id)
        source = next
      }
    }
    if (!applied.length) continue
    if (options.write) writeFileSync(file, source)
    changes.push({ file: relative(options.rootDir, file), codemods: applied })
  }
  return changes
}
