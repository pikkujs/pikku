import { readFile } from 'node:fs/promises'
import { relative } from 'node:path'
import { Lang, parse, type SgNode } from '@ast-grep/napi'
import type { ChecksMeta } from '@pikku/core/check'
import { findSourceFiles } from '../../../utils/find-source-files.js'

export type CheckDeclarationProblem = { file: string; message: string }

/** The value of a string literal, or undefined when it is anything that has to run to be known. */
const literal = (node: SgNode | null | undefined): string | undefined => {
  const text = node?.text() ?? ''
  if (node?.kind() !== 'string' && !/^`[^`$\\]*`$/.test(text)) return undefined
  const inner = text.slice(1, -1).replace(/\\(['`])/g, '$1')
  try {
    return JSON.parse(
      `"${inner.replace(/(\\.)|"/gs, (_all, kept) => kept ?? '\\"')}"`
    )
  } catch {
    return undefined
  }
}

/** The name a call is exported under, when it is written `export const name = …`. */
const exportedName = (call: SgNode): string | undefined => {
  const declarator = call.parent()
  const declaration = declarator?.parent()
  return declarator?.kind() === 'variable_declarator' &&
    declaration?.parent()?.kind() === 'export_statement'
    ? declarator.field('name')?.text()
    : undefined
}

const titleOf = (call: SgNode): string | undefined => {
  const config = call
    .field('arguments')
    ?.children()
    .find((child) => child.isNamed() && child.kind() !== 'comment')
  if (config?.kind() !== 'object') return undefined
  const title = config
    .children()
    .find(
      (child) =>
        child.kind() === 'pair' &&
        /^(['"]?)title\1$/.test(child.field('key')?.text() ?? '')
    )
  return literal(title?.field('value'))
}

/**
 * The checks one file exports. They are read from source, so the list is known
 * without running the project. One that cannot be read is a problem, never
 * left out quietly: a check that is not listed does not run.
 */
export const readChecks = (
  file: string,
  source: string
): { found: ChecksMeta; problems: CheckDeclarationProblem[] } => {
  const found: ChecksMeta = {}
  const problems: CheckDeclarationProblem[] = []
  const calls = parse(Lang.TypeScript, source)
    .root()
    .findAll({ rule: { kind: 'call_expression' } })
    .filter((call) => call.field('function')?.text() === 'pikkuCheck')
  for (const call of calls) {
    const name = exportedName(call)
    if (!file.endsWith('.check.ts')) {
      if (!name) continue
      problems.push({
        file,
        message: `Check '${name}' must live in a *.check.ts file.`,
      })
      continue
    }
    if (!name) {
      problems.push({
        file,
        message: `The check on line ${call.range().start.line + 1} must be written as \`export const name = pikkuCheck({ … })\`: it is read from source.`,
      })
      continue
    }
    const title = titleOf(call)
    if (title === undefined) {
      problems.push({
        file,
        message: `Check '${name}' needs a title that is a plain string, written in the call: it is read from source.`,
      })
      continue
    }
    found[name] = { title, file }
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
