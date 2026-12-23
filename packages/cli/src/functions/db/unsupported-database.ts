/**
 * Refuse a project whose only database is one Pikku does not run on.
 *
 * `mysqlUrl` used to select MySQL. Read as "no database", such a project would
 * start with its runs, sessions and secrets in memory and lose them on restart.
 * Beside a supported database the key is the app's own, for an addon to read.
 */
export function refuseUnsupportedDatabase(
  userConfig: object | null | undefined
): void {
  const config = (userConfig ?? {}) as Record<string, unknown>
  if (config.mysqlUrl && !config.postgresUrl && !config.sqliteDb) {
    throw new Error(
      'createConfig sets mysqlUrl, but Pikku does not run on MySQL. Set postgresUrl or sqliteDb for its own tables, and query MySQL through @pikku/addon-mysql.'
    )
  }
}
