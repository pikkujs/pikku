import { CLIError } from '@pikku/core/cli'
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  assertLocalDatabase,
  resolveDb,
  updateDatabase,
} from '../db/local-db.js'
import { wiredAddons } from '../db/addon-declarations.js'
import { confirmDestructive, generateWithApproval } from './db-generate.js'
import { loadUserConfigForDb } from './db-shared.js'
import { repairStubScenarioBarrel } from '../../utils/stale-leaves.js'

/**
 * The planner's messages name the migrations, and send people to write one.
 * Here it read the database, and no file would be applied.
 */
export const aboutDatabase = (message: string) =>
  message
    .replace(/ in a migration(?= (or|before) )/g, ' with SQL of your own')
    .replace(/so write that migration/g, 'so run the SQL for it yourself')
    .replace(/^The migration for/, 'The update for')
    .replace(/no migration creates it/g, 'the database does not have it')
    .replace(
      /neither it nor any migration creates/g,
      'neither it creates nor the database has'
    )
    .replace(
      /a person writes .*?(?=\.(\s|$))/gi,
      'run the SQL for it on the database yourself'
    )
    .replaceAll('the migrations have', 'the database has')
    .replaceAll('the migrations hold', 'the database holds')
    .replaceAll('the migrations do not', 'the database does not')
    .replaceAll('the migrations', 'the database')

/**
 * `db generate` and `db migrate` in one step for a project that commits no
 * migrations: the declarations are compared with the configured database, and
 * the difference is applied to it.
 */
export const dbUpdate = pikkuSessionlessFunc<
  { localOnly?: boolean; allowDestructive?: boolean },
  void
>({
  remote: true,
  func: async ({ logger, config, getInspectorState }, data) => {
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
        'pikku db update: no database configured — set sqliteDb or postgresUrl in your createConfig.'
      )
      throw new Error('no database configured')
    }
    if (data?.localOnly) assertLocalDatabase(resolved)

    await repairStubScenarioBarrel(logger, config)
    const state = await getInspectorState()
    const { result, declined } = await generateWithApproval(
      (allowDestructive, approved) =>
        updateDatabase(
          resolved,
          config.rootDir,
          config.sourceDirs,
          logger,
          wiredAddons(state),
          state.serviceAggregation.requiredServices,
          { allowDestructive, approved }
        ),
      data?.allowDestructive,
      async (changes) => {
        logger.error('db update: these changes lose data:')
        for (const change of changes) logger.error(`  ${change.what}`)
        return confirmDestructive({
          interactive: !!process.stdin.isTTY && !!process.stdout.isTTY,
          question: 'Apply them to the database? [y/N] ',
        })
      }
    )

    for (const note of result.notes) {
      logger.warn(`db update: ${aboutDatabase(note)}`)
    }
    if (result.refusals.length > 0 || result.destructive.length > 0) {
      for (const refusal of result.refusals) {
        logger.error(`  ${aboutDatabase(refusal)}`)
      }
      const changedMeanwhile = !declined && result.refusals.length === 0
      if (changedMeanwhile) {
        logger.error(
          'db update: the database changed while you were answering, and these would now be lost too:'
        )
        for (const change of result.destructive) {
          logger.error(`  ${change.what}`)
        }
        logger.error('  Nothing was applied. Run it again to decide.')
        throw new CLIError('db update refused')
      }
      logger.error(
        result.refusals.length > 0
          ? 'db update: refused, and the database was not changed.'
          : 'db update: the database was not changed. Back it up, then re-run with --allowDestructive to apply them.'
      )
      throw new CLIError('db update refused')
    }
    for (const { source, file } of result.written) {
      logger.info(`db update: applied ${file} for ${source}`)
    }
    if (result.written.length === 0) {
      logger.info('db update: the database is up to date')
    }
  },
})
