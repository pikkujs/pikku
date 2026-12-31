import { relative } from 'node:path'
import type { PikkuCompiler } from '@pikku/core/compiler'
import type { Config } from '../../../../types/application-types.js'
import { findSourceFiles } from '../../../utils/find-source-files.js'
import { loadFreshUserModule } from '../../commands/load-user-project.js'

export type CompilerEntry = {
  source: string
  name: string
  compiler: PikkuCompiler
  /** Built-in outputs already imported by other generators. */
  targets?: Record<string, string>
}

export async function discover(
  config: Pick<Config, 'rootDir' | 'sourceDirs' | 'ignoreFiles'>
) {
  const paths = await findSourceFiles(
    config.rootDir,
    config.sourceDirs,
    config.ignoreFiles ?? [],
    '**/*.compiler.ts'
  )
  const declarations = new Map<string, CompilerEntry>()
  for (const path of [...new Set(paths)].sort()) {
    const source = relative(config.rootDir, path).replaceAll('\\', '/')
    const module = await loadFreshUserModule(path)
    for (const [name, compiler] of Object.entries(module)) {
      if (compiler?.kind !== 'pikkuCompiler') continue
      if (
        !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) ||
        name === 'default' ||
        !['beforeInspection', 'afterInspection'].includes(compiler.phase) ||
        typeof compiler.func !== 'function' ||
        typeof compiler.title !== 'string' ||
        (compiler.reads !== undefined &&
          !(
            Array.isArray(compiler.reads) &&
            compiler.reads.every((file: unknown) => typeof file === 'string')
          )) ||
        !compiler.title.trim()
      ) {
        throw new Error(
          `Invalid compiler export ${source}#${name}. Use a named pikkuCompiler declaration.`
        )
      }
      const key = name.toLowerCase()
      const other = declarations.get(key)
      if (other)
        throw new Error(
          `Duplicate compiler ${name} in ${source} and ${other.source}`
        )
      declarations.set(key, { name, source, compiler })
    }
  }
  return declarations.values()
}
