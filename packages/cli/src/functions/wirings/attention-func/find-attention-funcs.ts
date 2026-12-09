import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { AttentionFuncMeta } from '@pikku/core/attention-func'
import { findSourceFiles } from '../../../utils/find-source-files.js'
import { installedPackageDir } from '../../commands/meta-addons.js'
import {
  readAttentionFuncs,
  type AttentionFuncProblem,
  type FoundAttentionFunc,
} from './serialize-attention-funcs.js'

/** The attention funcs declared in this project's own source. */
export const findProjectAttentionFuncs = async (config: {
  rootDir: string
  sourceDirs: string[]
  ignoreFiles?: string[]
}): Promise<{
  found: FoundAttentionFunc[]
  problems: AttentionFuncProblem[]
}> => {
  const files = await findSourceFiles(
    config.rootDir,
    config.sourceDirs,
    config.ignoreFiles ?? [],
    '**/*.ts'
  )
  const found: FoundAttentionFunc[] = []
  const problems: AttentionFuncProblem[] = []
  for (const file of files) {
    const source = await readFile(file, 'utf8')
    if (!source.includes('pikkuAttentionFunc')) continue
    const read = readAttentionFuncs(file, source)
    found.push(...read.found)
    problems.push(...read.problems)
  }
  return { found, problems }
}

/** A widget the app runs, and the name its func is invoked by. */
export type AttentionCall = {
  widget: string
  every: string
  timeout?: number
  rpcName: string
}

/**
 * The widgets the wired addons declare, read from the attention metadata each
 * one publishes. A remote addon contributes none: its funcs run on its host.
 */
export const installedAttentionCalls = async (
  rootDir: string,
  declarations: Iterable<[string, { package: string; remote?: unknown }]>,
  metaFile: string
): Promise<AttentionCall[]> => {
  const calls: AttentionCall[] = []
  for (const [namespace, declaration] of declarations) {
    if (declaration.remote) continue
    const dir = installedPackageDir(rootDir, declaration.package)
    if (!dir) continue
    for (const base of ['dist/.pikku/addon', '.pikku/addon']) {
      let source: string
      try {
        source = await readFile(
          join(dir, base, 'attention', basename(metaFile)),
          'utf8'
        )
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      const meta: AttentionFuncMeta =
        JSON.parse(source).attentionFuncsMeta ?? {}
      for (const [widget, declared] of Object.entries(meta)) {
        calls.push({
          widget,
          every: declared.every,
          timeout: declared.timeout,
          rpcName: `${namespace}:${declared.exportedName}`,
        })
      }
      break
    }
  }
  return calls
}
