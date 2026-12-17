/**
 * `@pikku/deploy-standalone/runtime` — the sliver of this package that runs
 * inside the shipped artifact rather than on the build machine.
 *
 * A generated standalone entry imports from here, so the code is unit-tested
 * in TypeScript instead of being a string the adapter emits and nobody runs.
 */
export {
  DATA_DIR_ENV,
  PARENT_PID_ENV,
  watchParentProcess,
} from './parent-watch.js'
export type { ParentWatch, ParentWatchOptions } from './parent-watch.js'

export {
  parseStandaloneCommand,
  runStandaloneCommand,
  runDbCommand,
  runBackupCommand,
  resolveMigrationsDir,
  MIGRATIONS_DIR_ENV,
} from './cli.js'
export type {
  StandaloneCommand,
  StandaloneDb,
  StandaloneSqliteDb,
  StandalonePostgresDb,
  PostgresSql,
  CommandOutput,
  ParseOptions,
} from './cli.js'

export {
  resolveContentSigningKey,
  CONTENT_SIGNING_KEY_FILE,
} from './content-signing-key.js'

export { materializeEmbeddedFiles } from './sqlite-extensions.js'
export type { EmbeddedFile } from './sqlite-extensions.js'
