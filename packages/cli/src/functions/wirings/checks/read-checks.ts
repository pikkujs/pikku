import { readFile } from 'node:fs/promises'
import { relative } from 'node:path'
import type { ChecksMeta } from '@pikku/core/check'
import { findSourceFiles } from '../../../utils/find-source-files.js'

export type CheckDeclarationProblem = { file: string; message: string }

const DECLARATION =
  /export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*pikkuCheck\s*\(\s*\{/g
const TITLE =
  /^(?:\s|,|\w+\s*:\s*(?:'[^'\n]*'|"[^"\n]*"|true|false|\d+)\s*,)*title\s*:\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/

const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

/** The checks one file exports. A title is read from source, so it must be a plain string, ahead of the functions. */
export const readChecks = (
  file: string,
  source: string
): { found: ChecksMeta; problems: CheckDeclarationProblem[] } => {
  const found: ChecksMeta = {}
  const problems: CheckDeclarationProblem[] = []
  const code = withoutComments(source)
  for (const match of code.matchAll(DECLARATION)) {
    const name = match[1]!
    const title = TITLE.exec(code.slice(match.index! + match[0].length))
    if (!title) {
      problems.push({
        file,
        message: `Check '${name}' needs a title that is a plain string, written first: it is read from source.`,
      })
    } else if (!file.endsWith('.check.ts')) {
      problems.push({
        file,
        message: `Check '${name}' must live in a *.check.ts file.`,
      })
    } else {
      const text = (title[1] ?? title[2])!.replace(/\\(.)/g, '$1')
      found[name] = { title: text, file }
    }
  }
  return { found, problems }
}

/** Every check a project declares in its own source, by export name. */
export const findProjectChecks = async (config: {
  rootDir: string
  sourceDirs: string[]
  ignoreFiles?: string[]
}): Promise<{ found: ChecksMeta; problems: CheckDeclarationProblem[] }> => {
  const files = await findSourceFiles(
    config.rootDir,
    config.sourceDirs,
    config.ignoreFiles ?? []
  )
  const found: ChecksMeta = {}
  const problems: CheckDeclarationProblem[] = []
  for (const path of files) {
    const source = await readFile(path, 'utf8')
    if (!source.includes('pikkuCheck')) continue
    const file = relative(config.rootDir, path).replaceAll('\\', '/')
    const read = readChecks(file, source)
    problems.push(...read.problems)
    for (const [name, check] of Object.entries(read.found)) {
      if (found[name]) {
        problems.push({
          file,
          message: `Check '${name}' is already declared in ${found[name].file}.`,
        })
      } else found[name] = check
    }
  }
  return { found, problems }
}
