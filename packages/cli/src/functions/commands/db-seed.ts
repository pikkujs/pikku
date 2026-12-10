import { pikkuSessionlessFunc } from '#pikku/function'
import { resolveDb, devSeed, firstTableWithRows } from '../db/local-db.js'
import { loadUserConfigForDb } from './db-shared.js'

/**
 * Apply the dev seed (`db/<engine>-dev-seed.sql`) to the current database,
 * without wiping it. Only an empty database is seeded: the file is plain
 * `INSERT`s, so a second run would duplicate or fail. `pikku db reset` is the
 * way back to empty.
 */
export const dbSeed = pikkuSessionlessFunc<void, void>({
  remote: true,
  func: async ({ logger, config }) => {
    if (process.env.NODE_ENV === 'production') {
      logger.error(
        'pikku db seed refused: NODE_ENV=production. This command only runs in dev.'
      )
      throw new Error('pikku db seed refused: NODE_ENV=production')
    }
    const userConfig = await loadUserConfigForDb({ config, logger })
    if (!userConfig) return
    const resolved = resolveDb(
      userConfig,
      config.rootDir,
      config.outDir,
      config.runtimeDir,
      config.db
    )
    if (!resolved) {
      logger.error(
        'pikku db seed: no database configured — set sqliteDb, postgresUrl or mysqlUrl in your createConfig.'
      )
      throw new Error('no database configured')
    }
    const filled = await firstTableWithRows(resolved)
    if (filled) {
      const message = `pikku db seed refused: ${filled} already has rows. Seeding only works on an empty database; run pikku db reset to start again.`
      logger.error(message)
      throw new Error(message)
    }
    const result = await devSeed(resolved)
    logger.info(
      result.applied
        ? `db seed: seeded ${resolved.devSeedFile} (${result.bytes} bytes)`
        : `db seed: no dev seed applied (${resolved.devSeedFile} not found)`
    )
  },
})
