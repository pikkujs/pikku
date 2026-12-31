import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { Lang, parse, type SgNode } from '@ast-grep/napi'
import { addonResolutionDirs } from '@pikku/inspector'
import { installedPackageDir } from '../../commands/meta-addons.js'
import { findSourceFiles } from '../../../utils/find-source-files.js'

/**
 * The add-ons the list was made from, beside it, so `pikku validate` can tell
 * when one has since shipped a check the list does not have.
 */
export const CHECK_ADDONS_FILE = 'check/pikku-checks-addons.gen.json'

/** `file` is where the add-on is wired, relative to the folder of the config. */
export type CheckAddons = [string, { package: string; file?: string }][]

/** Where `pikku all` says it has not finished, in the folder it generates into. */
export const INCOMPLETE_FILE = 'pikku-all-incomplete'

export type CheckDeclarationProblem = { file: string; message: string }

/** Where a generated tree keeps its list of checks. */
export const CHECKS_FILE = 'check/pikku-checks-meta.gen.json'

/** The checks a project runs, as `pikku all` lists them for `pikku validate`. */
export type ChecksMeta = Record<
  string,
  {
    title: string
    /** Relative to the folder of the pikku.config.json, the project's or the add-on's. */
    file: string
    /**
     * The add-on that ships it: what it is wired as, where it is installed
     * relative to the project's folder, and where in it the build is.
     */
    addon?: { name: string; package: string; dir: string; built: string }
  }
>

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
  const found: ChecksMeta = Object.create(null)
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
  return { found: { ...found }, problems }
}

/** Every check a project declares in its own source, by export name. */
export const findProjectChecks = async (config: {
  rootDir: string
  configDir: string
  sourceDirs: string[]
  ignoreFiles?: string[]
}): Promise<{ found: ChecksMeta; problems: CheckDeclarationProblem[] }> => {
  const files = await findSourceFiles(
    config.rootDir,
    config.sourceDirs,
    config.ignoreFiles ?? []
  )
  const found: ChecksMeta = Object.create(null)
  const problems: CheckDeclarationProblem[] = []
  for (const path of files) {
    const source = await readFile(path, 'utf8')
    if (!source.includes('pikkuCheck')) continue
    const file = relative(config.configDir, path).replaceAll('\\', '/')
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
  return { found: { ...found }, problems }
}

/** Where the package's `./.pikku/*` export says its generated files are. */
const exportedPikkuDir = (dir: string): string | undefined => {
  const { exports } = JSON.parse(
    readFileSync(join(dir, 'package.json'), 'utf8')
  )
  let target = exports?.['./.pikku/*']
  while (target && typeof target === 'object') {
    target =
      target.import ??
      target.node ??
      target.default ??
      Object.entries(target).find(([key]) => key !== 'types')?.[1]
  }
  return typeof target === 'string'
    ? target.replace(/^\.\//, '').replace(/\/?\*.*$/, '')
    : undefined
}

/**
 * The checks the wired add-ons ship, from the list each one publishes. A remote
 * add-on contributes none: its package is not installed.
 */
export const installedChecks = async (
  { rootDir, configDir }: { rootDir: string; configDir: string },
  declarations: Iterable<
    [string, { package: string; file?: string; remote?: unknown }]
  >,
  notInstalled: (name: string, packageName: string) => void = () => {}
): Promise<ChecksMeta> => {
  const found: ChecksMeta = Object.create(null)
  for (const [name, declaration] of declarations) {
    if (declaration.remote) continue
    const dir = addonResolutionDirs(rootDir, declaration.file)
      .map((from) => installedPackageDir(from, declaration.package))
      .find((found) => found !== undefined)
    if (!dir) {
      notInstalled(name, declaration.package)
      continue
    }
    const exported = exportedPikkuDir(dir)
    const bases =
      exported === undefined
        ? ['dist/.pikku/addon', '.pikku/addon']
        : [exported]
    for (const base of bases) {
      const list = join(dir, base, CHECKS_FILE)
      if (!existsSync(list)) continue
      const shipped: ChecksMeta = JSON.parse(await readFile(list, 'utf8'))
      // The module comes from the same build as the list. An export that points
      // at the unbuilt tree means source, whatever an old `dist` holds.
      const at = base.indexOf('.pikku')
      const built =
        at > 0 ? base.slice(0, at) : base === exported ? '' : 'dist/'
      for (const [check, { title, file }] of Object.entries(shipped)) {
        const addon = {
          name,
          package: declaration.package,
          dir: relative(configDir, dir).replaceAll('\\', '/'),
          built,
        }
        found[`${name}:${check}`] = { title, file, addon }
      }
      break
    }
  }
  return { ...found }
}
