import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path'
import type { ResolvedDb } from '../db/local-db.js'
import type { CiRun, CiStage } from './schemas.js'
import { isPathSpecifier } from '../commands/platform-services-option.js'
import { splitProviderModule } from '../commands/provider-modules-option.js'

/**
 * `path` with every symlink in it resolved, as far as it exists: a file that is
 * not there yet is judged by where its directory really is. A path as written
 * (`..`, a committed link, a linked directory) says nothing about where a file
 * lands.
 */
const realPath = (path: string, depth = 0): string => {
  const absolute = resolve(path)
  let existing = absolute
  const rest: string[] = []
  const exists = (p: string) => {
    try {
      lstatSync(p)
      return true
    } catch {
      return false
    }
  }
  while (!exists(existing)) {
    const parent = dirname(existing)
    if (parent === existing) return absolute
    rest.unshift(basename(existing))
    existing = parent
  }
  try {
    return join(realpathSync(existing), ...rest)
  } catch {
    // A link whose target is not there (yet): follow it by hand.
    if (depth > 20) return absolute
    return join(
      realPath(resolve(dirname(existing), readlinkSync(existing)), depth + 1),
      ...rest
    )
  }
}

/**
 * Whether the database a run would migrate belongs to the worktree: a SQLite
 * file or embedded PGlite directory inside `dir`, which goes when the worktree
 * does. A Postgres or MySQL server is not, however local its address, because
 * the worktree uses whatever URL its committed config names, which may be the
 * developer's own server; and a file outside `dir` is shared too.
 */
export const worktreeOwnsDatabase = (
  resolved: ResolvedDb | null,
  dir: string
): boolean => {
  const root = realPath(dir)
  const inside = (path: string) => {
    const rel = relative(root, realPath(path))
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  }
  if (!resolved) return false
  if (resolved.dialect === 'sqlite') return inside(resolved.dbFile)
  if (resolved.dialect === 'postgres') {
    return (
      resolved.mode === 'pglite' &&
      !!resolved.pgliteDir &&
      inside(resolved.pgliteDir)
    )
  }
  return false
}

/** The threshold the audit stage gates on. */
export const CI_AUDIT_THRESHOLD = 'high'

export const planResultFile = (run: CiRun) => join(run.stateDir, 'plan.json')
export const applyResultFile = (run: CiRun) => join(run.stateDir, 'apply.json')

export type CiCommand = {
  /** Unset means this same CLI, so a child never runs another pikku version. */
  command?: string
  args: string[]
  /** For the stages that open a database, which must only ever be a local one. */
  dropDatabaseUrl?: boolean
}

const stageCommand = (stage: CiStage, run: CiRun): CiCommand => {
  const provider = run.provider ? ['-p', run.provider] : []
  const providerModules = run.providerModules.flatMap((module) => [
    '--providerModules',
    module,
  ])
  switch (stage) {
    case 'install':
      return { command: 'bun', args: ['install', '--frozen-lockfile'] }
    case 'bootstrap':
      return { args: ['bootstrap'] }
    case 'dbMigrate':
      return {
        // `--localOnly` only means loopback. A destructive migration is allowed
        // only when the run has established that the database is disposable
        // (the worktree's own file, or an explicit --allowDestructive); a
        // worktree on its own proves nothing, since it uses whatever local
        // URL the committed config names.
        args: [
          'db',
          'migrate',
          '--localOnly',
          ...(run.allowDestructive ? ['--allowDestructive'] : []),
        ],
        dropDatabaseUrl: true,
      }
    case 'all':
      return { args: ['all', '--failOnError'] }
    case 'validate':
      return {
        args: [
          'validate',
          ...(run.skipDeployChecks ? ['--skipDeployChecks'] : []),
        ],
      }
    case 'audit':
      return {
        args: [
          'audit',
          '--failOn',
          CI_AUDIT_THRESHOLD,
          ...(run.auditBaseline ? ['--baseline', run.auditBaseline] : []),
        ],
      }
    case 'test':
      return { command: 'bun', args: ['run', 'test'] }
    case 'appBuild':
      return { args: ['app', 'build'] }
    case 'appBuildServed':
      return { args: ['app', 'build', '--onlyServed'] }
    case 'appBuildRest':
      return { args: ['app', 'build', '--skipServed'] }
    case 'plan':
      return {
        args: [
          'deploy',
          'plan',
          ...provider,
          '--resultFile',
          planResultFile(run),
          ...providerModules,
          ...run.platformServices.flatMap((module) => [
            '--platformServices',
            module,
          ]),
        ],
      }
    case 'apply':
      return {
        args: [
          'deploy',
          'apply',
          ...provider,
          ...providerModules,
          '--fromPlan',
          '--resultFile',
          applyResultFile(run),
        ],
      }
  }
}

/**
 * The host's `--platformServices` for the plan stage, which runs in a throwaway
 * worktree. A path inside the project is moved into the worktree with
 * `moved`, so the bundle takes the file from the commit under test and the
 * build knows it is the host's, not the app's lifecycle. A path outside the
 * project is made absolute; a package is left for the worktree's own install.
 */
export const ciPlatformServices = (
  modules: readonly string[] | undefined,
  rootDir: string,
  moved: (path: string) => string
): string[] =>
  (modules ?? []).map((module) => ciModulePath(module, rootDir, moved))

const ciModulePath = (
  module: string,
  rootDir: string,
  moved: (path: string) => string
): string => {
  if (!isPathSpecifier(module)) return module
  const path = resolve(rootDir, module)
  const inside = relative(rootDir, path)
  const outside =
    inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)
  return outside ? path : moved(path)
}

/**
 * The host's `--providerModules` entries for the plan and apply stages, with
 * the module of each handled as `ciPlatformServices` handles a platform
 * services module.
 */
export const ciProviderModules = (
  entries: readonly string[] | undefined,
  rootDir: string,
  moved: (path: string) => string
): string[] =>
  (entries ?? []).map((entry) => {
    const { name, module } = splitProviderModule(entry)
    return `${name}=${ciModulePath(module, rootDir, moved)}`
  })

/** Every child pikku reads the same config as the run, not one it finds itself. */
export const ciStageCommand = (stage: CiStage, run: CiRun): CiCommand => {
  const step = stageCommand(stage, run)
  return step.command
    ? step
    : { ...step, args: [...step.args, `--config=${run.configFile}`] }
}

export const ciEnv = ({ dropDatabaseUrl }: CiCommand): NodeJS.ProcessEnv => {
  // oxlint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
  const env: NodeJS.ProcessEnv = { ...process.env, CI: '1' }
  if (dropDatabaseUrl) delete env.DATABASE_URL
  // A child runs an unmerged branch in a throwaway worktree: it gets that
  // worktree's runtime directory, never the developer's database, content
  // and keys that PIKKU_RUNTIME_DIR points this run at.
  delete env.PIKKU_RUNTIME_DIR
  return env
}
