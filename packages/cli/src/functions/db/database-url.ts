import type { VariablesService } from '@pikku/core/services'
import type { UserConfigShape } from '../commands/db-shared.js'

/**
 * Parse a DATABASE_URL string into the subset of UserConfigShape that resolveDb understands.
 * - postgres(ql):// → { postgresUrl }
 * - libsql:// or http(s):// → {} (remote, not handled by the CLI layer)
 * - any other `scheme://` is refused, so it is never opened as a file of that name
 * - anything else → { sqliteDb } (local file path)
 */
export function parseDatabaseUrl(
  url: string
): Pick<UserConfigShape, 'sqliteDb' | 'postgresUrl'> {
  if (/^postgres(ql)?:\/\//.test(url)) return { postgresUrl: url }
  if (/^(libsql|https?):\/\//.test(url)) return {}
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]
  if (scheme && !/^(file|sqlite)$/i.test(scheme)) {
    throw new Error(
      `DATABASE_URL has the unsupported scheme '${scheme}://'. Use a postgres:// URL or a path to a SQLite file.`
    )
  }
  return { sqliteDb: url }
}

export type RunningDbConfig = UserConfigShape & {
  /** `DATABASE_URL` picked a Postgres that the project's config does not name. */
  fromEnvironment?: boolean
}

/**
 * `DATABASE_URL` wins over what `createConfig` says. `pikku dev`, `pikku serve`
 * and the database commands all choose by this one rule, so a migration lands
 * in the database the app then opens.
 */
export async function applyDatabaseUrl(
  userConfig: UserConfigShape,
  variables: Pick<VariablesService, 'get'>
): Promise<RunningDbConfig> {
  const url = await variables.get('DATABASE_URL')
  if (!url) return userConfig
  const { sqliteDb: _sqliteDb, postgresUrl, ...rest } = userConfig
  const fromUrl = parseDatabaseUrl(url)
  return {
    ...rest,
    ...fromUrl,
    fromEnvironment:
      !!fromUrl.postgresUrl && fromUrl.postgresUrl !== postgresUrl,
  }
}
