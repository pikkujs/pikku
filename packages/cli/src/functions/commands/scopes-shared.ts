import { readFile } from 'node:fs/promises'
import type { Kysely } from 'kysely'
import type { VariablesService } from '@pikku/core/services'
import type { FlatScope, ScopeDefinitionsMeta } from '@pikku/core/scope'
import { flattenScopeDefinitions } from '@pikku/core/scope'
import { KyselyScopeService } from '@pikku/kysely'
import type { KyselyPikkuDB } from '@pikku/kysely'
import { assertLocalDatabase, createKysely, resolveDb } from '../db/local-db.js'
import { loadRunningDbConfig } from './db-shared.js'

type Logger = {
  info: (msg: string) => void
  warn: (msg: string) => void
  error: (msg: string) => void
}

/**
 * Reads the generated scope metadata and flattens it to the declared scope set.
 *
 * Returns `null` — never an empty array — when the file cannot be read, so a
 * caller can tell "nothing is declared" apart from "we failed to find out".
 * `prune` deletes everything not in this set, so conflating the two would wipe
 * every scope in the database.
 */
const isScopeDefinitionsMeta = (
  value: unknown
): value is ScopeDefinitionsMeta =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(
    (def) =>
      typeof def === 'object' &&
      def !== null &&
      !Array.isArray(def) &&
      typeof (def as { name?: unknown }).name === 'string'
  )

export const loadDeclaredScopes = async (
  scopesMetaJsonFile: string,
  logger: Logger
): Promise<FlatScope[] | null> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(scopesMetaJsonFile, 'utf8'))
  } catch {
    logger.error(
      `pikku scopes: no scope metadata at ${scopesMetaJsonFile}.\n` +
        `  Run \`pikku all\` to generate it.`
    )
    return null
  }

  if (!isScopeDefinitionsMeta(parsed)) {
    logger.error(
      `pikku scopes: the scope metadata at ${scopesMetaJsonFile} is malformed.\n` +
        `  Run \`pikku all\` to regenerate it.`
    )
    return null
  }

  return flattenScopeDefinitions(Object.values(parsed))
}

export type OpenedScopeService = {
  service: KyselyScopeService
  /**
   * The same connection the service holds, for the one thing it cannot answer:
   * a user's id from their address. Grants are keyed by id, and the `user`
   * table those ids come from is better-auth's, not the scope schema's.
   */
  db: Kysely<KyselyPikkuDB>
  destroy: () => Promise<void>
}

/**
 * Opens a ScopeService against the project's configured database and brings the
 * `declared` marks up to date with the code.
 *
 * The sync is deliberate: the marks are otherwise only as fresh as the last app
 * boot, so an audit run straight after a code change would report stale
 * answers. It is safe to do here because syncing is purely additive — it
 * upserts and marks, and never deletes a scope or revokes a grant.
 */
export const openScopeService = async (
  {
    config,
    logger,
    variables,
  }: {
    config: {
      rootDir: string
      outDir: string
      runtimeDir?: string
      sourceDirs: string[]
      db?: { schema?: string; defaultSchema?: string }
    }
    logger: Logger
    variables: Pick<VariablesService, 'get'>
  },
  declared: FlatScope[],
  command: string
): Promise<OpenedScopeService | null> => {
  const userConfig = await loadRunningDbConfig({
    config,
    logger,
    variables,
  })
  if (!userConfig) {
    return null
  }

  const resolved = resolveDb(
    userConfig,
    config.rootDir,
    config.outDir,
    config.runtimeDir,
    config.db
  )
  if (!resolved) {
    logger.error(
      `${command}: no database configured — set sqliteDb or postgresUrl in your createConfig.`
    )
    throw new Error('no database configured')
  }

  // Opening the service already writes the declared scopes, so even an audit
  // must not reach a shared database that only the shell names.
  if (userConfig.fromEnvironment) {
    assertLocalDatabase(resolved, 'change the scopes of')
  }

  const db = await createKysely<KyselyPikkuDB>(resolved)
  try {
    const service = new KyselyScopeService(db)
    await service.init()
    await service.syncScopes(declared)
    return { service, db, destroy: () => db.destroy() }
  } catch (e) {
    await db.destroy()
    throw e
  }
}

/**
 * Renders undeclared scopes and the roles that would lose them — the blast
 * radius, shown before anything is deleted.
 */
export const reportStaleScopes = (
  stale: Array<{ scope: string; roles: string[] }>,
  logger: Logger
): void => {
  for (const { scope, roles } of stale) {
    const held =
      roles.length > 0
        ? `held by ${roles.length} role(s): ${roles.join(', ')}`
        : 'held by no role'
    logger.info(`  ${scope.padEnd(40)} ${held}`)
  }
}
