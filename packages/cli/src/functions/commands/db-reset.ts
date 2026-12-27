import { pikkuSessionlessFunc } from '#pikku/function'
import {
  assertLocalDatabase,
  resolveDb,
  reset,
  migrateAndCodegen,
  devSeed,
} from '../db/local-db.js'
import { wiredAddons } from '../db/addon-declarations.js'
import { loadRunningDbConfig } from './db-shared.js'
import { repairStubScenarioBarrel } from '../../utils/stale-leaves.js'

/**
 * Wipe the dev database, replay every migration, then apply the dev seed.
 *
 * Seeding lives here rather than in a command of its own so it only ever meets
 * a freshly migrated, empty database. That is what lets a seed file be plain
 * `INSERT`s: there is no path that applies it twice, so it never has to defend
 * itself with `INSERT OR IGNORE` or `ON CONFLICT DO NOTHING`.
 */
export const dbReset = pikkuSessionlessFunc<{ noSeed?: boolean }, void>({
  remote: true,
  func: async (
    { logger, config, getInspectorState, variables },
    { noSeed }
  ) => {
    if (String(await variables.get('NODE_ENV')) === 'production') {
      logger.error(
        'pikku db reset refused: NODE_ENV=production. This command only runs in dev.'
      )
      throw new Error('pikku db reset refused: NODE_ENV=production')
    }

    const userConfig = await loadRunningDbConfig({
      config,
      logger,
      variables,
    })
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
        'pikku db reset: no database configured — set sqliteDb or postgresUrl in your createConfig.'
      )
      throw new Error('no database configured')
    }

    // A DATABASE_URL left in the shell must not cost anyone a shared database.
    // One the project's own config names is the project's to wipe.
    if (userConfig.fromEnvironment) assertLocalDatabase(resolved, 'reset')

    await reset(resolved, config.rootDir)
    logger.info(
      resolved.dialect === 'sqlite'
        ? `db reset: removed ${resolved.dbFile}`
        : resolved.mode === 'pglite'
          ? `db reset: removed ${resolved.pgliteDir}`
          : 'db reset: cleared non-system Postgres schemas'
    )

    await repairStubScenarioBarrel(logger, config)
    const { migrate, codegen, zod } = await migrateAndCodegen(
      resolved,
      // Reset has just emptied the database, so there are no rows to rewrite.
      {
        allowDestructive: true,
        addons: wiredAddons(await getInspectorState()),
      }
    )
    for (const warning of codegen.warnings) {
      logger.diagnostic(warning)
    }
    for (const name of migrate.applied) {
      logger.info(`db reset: applied ${name}`)
    }
    logger.info(
      codegen.written
        ? `db reset: regenerated ${codegen.outFile} (${codegen.tables.length} tables)`
        : `db reset: ${codegen.outFile} unchanged`
    )
    logger.info(
      zod.written
        ? `db reset: regenerated ${zod.outFile} (${zod.tables.length} tables)`
        : `db reset: ${zod.outFile} unchanged`
    )

    // Both lines report on the SEED STEP, never on the database. A migration
    // is free to carry rows — data a deployed stage needs is migration data —
    // so "database is empty" was a verdict this step has no standing to reach,
    // and it read as a failed reset every time it was wrong.
    if (noSeed) {
      logger.info('db reset: --no-seed, skipping the dev seed')
      return
    }

    const devSeedResult = await devSeed(resolved)
    logger.info(
      devSeedResult.applied
        ? `db reset: seeded ${resolved.devSeedFile} (${devSeedResult.bytes} bytes)`
        : `db reset: no dev seed applied (${resolved.devSeedFile} not found)`
    )
  },
})
