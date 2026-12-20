import { isAbsolute, join, relative } from 'node:path'
import { resolveDb } from '../db/local-db.js'
import { loadUserConfigForDb } from '../commands/db-shared.js'
import { ciEnv, worktreeOwnsDatabase } from './stages.js'

type LoadOptions = Parameters<typeof loadUserConfigForDb>[0]

/**
 * The runtime directory the child that migrates in the worktree resolves.
 * `ciEnv` drops PIKKU_RUNTIME_DIR, so a runtime directory inside this project
 * becomes the worktree's own copy of it. One outside the project is shared
 * with this checkout and returned as it is, which `worktreeOwnsDatabase` then
 * never counts as disposable.
 */
const worktreeRuntimeDir = (
  config: { rootDir: string; runtimeDir: string },
  dir: string
): string => {
  const rel = relative(config.rootDir, config.runtimeDir)
  return rel.startsWith('..') || isAbsolute(rel)
    ? config.runtimeDir
    : join(dir, rel)
}

/**
 * Whether the database the worktree would migrate goes when the worktree does.
 * Read from the project's own `createConfig`, as `db migrate` reads it; one that
 * cannot be read or resolved is not known to be disposable.
 */
export const worktreeOwnsConfiguredDatabase = async (
  config: LoadOptions['config'] & {
    runtimeDir: string
    db?: Parameters<typeof resolveDb>[4]
  },
  logger: LoadOptions['logger'],
  dir: string,
  outDir: string
): Promise<boolean> => {
  // The config is read, and the database resolved, in the environment the
  // child that migrates will have (`CI=1`, no `DATABASE_URL`), not the parent's:
  // a config that branches on either would otherwise be judged on the wrong
  // branch. The parent's own environment is put back afterwards.
  const childEnv = ciEnv({ args: [], dropDatabaseUrl: true })
  const keys = ['CI', 'DATABASE_URL']
  // oxlint-disable-next-line node/no-process-env -- saves the process env so the check can restore it afterwards
  const saved = keys.map((k) => [k, process.env[k]] as const)
  for (const k of keys) {
    // oxlint-disable-next-line node/no-process-env -- sets the process-wide env that child processes and later code read
    if (childEnv[k] === undefined) delete process.env[k]
    // oxlint-disable-next-line node/no-process-env -- sets the process-wide env that child processes and later code read
    else process.env[k] = childEnv[k]
  }
  try {
    // From the worktree's own copy of the config, which is what runs there.
    const inTree = { ...config, rootDir: dir }
    // A config that stood in for one that would not load (it may load once the
    // install has run, and name another database) is not one that was read.
    let fellBack = false
    const userConfig = await loadUserConfigForDb({
      config: inTree,
      logger,
      onFallback: () => {
        fellBack = true
      },
    })
    return (
      !!userConfig &&
      !fellBack &&
      worktreeOwnsDatabase(
        resolveDb(
          userConfig,
          dir,
          outDir,
          worktreeRuntimeDir(config, dir),
          config.db
        ),
        dir
      )
    )
  } catch {
    return false
  } finally {
    for (const [k, v] of saved) {
      // oxlint-disable-next-line node/no-process-env -- sets the process-wide env that child processes and later code read
      if (v === undefined) delete process.env[k]
      // oxlint-disable-next-line node/no-process-env -- sets the process-wide env that child processes and later code read
      else process.env[k] = v
    }
  }
}
