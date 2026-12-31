import { resolve } from 'node:path'
import type { Config } from '../../../../types/application-types.js'
import { discover } from './discover.js'

/** The files the project's compilers say they read, so a watcher can look at them too. */
export async function compilerReads(
  config: Pick<Config, 'rootDir' | 'sourceDirs' | 'ignoreFiles'>
): Promise<string[]> {
  const files = new Set<string>()
  for (const { compiler } of await discover(config))
    for (const file of compiler.reads ?? [])
      files.add(resolve(config.rootDir, file))
  return [...files]
}
