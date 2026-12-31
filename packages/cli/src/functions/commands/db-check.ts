import { CLIError } from '@pikku/core/cli'
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  resolveDb,
  computeDeclaredTablesDrift,
  declaredSqliteConstraintNotice,
  computeSchemaDrift,
} from '../db/local-db.js'
import { SQLITE_UNENFORCED_RULE } from '../db/sqlite-constraint-notice.js'
import { wiredAddons } from '../db/addon-declarations.js'
import { loadRunningDbConfig } from './db-shared.js'
import { repairStubScenarioBarrel } from '../../utils/stale-leaves.js'

/**
 * Report how the configured database differs from the schema its migrations
 * define.
 *
 * Answers the question nobody can otherwise answer without going and looking by
 * hand: does this database still match what we wrote down? Missing tables and
 * columns fail the command — the database is behind and a migration has not
 * been applied. Tables the migrations never mention are reported but never
 * fail: something created them outside the migration history, which is worth
 * seeing but is not this command's to fix.
 */
export const dbCheck = pikkuSessionlessFunc<{}, void>({
  remote: true,
  func: async ({ logger, config, getInspectorState, variables }) => {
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
        'pikku db check: no database configured — set sqliteDb or postgresUrl in your createConfig.'
      )
      throw new Error('no database configured')
    }

    await repairStubScenarioBarrel(logger, config)
    const addons = wiredAddons(await getInspectorState())
    const drift = await computeSchemaDrift(
      resolved,
      config.rootDir,
      config.sourceDirs,
      logger
    )

    // Table names elide the schema they landed in, which reads as ambiguous in
    // a report whose whole point can be a second copy of `app.orders` sitting
    // in `public`. Put the schema back for display only — the configured one
    // when there is one, since that is where these tables belong.
    const qualify = (table: string) =>
      resolved.dialect === 'postgres' && !table.includes('.')
        ? `${resolved.schema ?? 'public'}.${table}`
        : table

    if (drift.runtimeTables.length) {
      logger.info(
        `db check: ${drift.runtimeTables.length} table(s) the pikku runtime created at boot, which no migration records:`
      )
      for (const table of drift.runtimeTables) {
        logger.info(`  ${qualify(table)}`)
      }
      logger.info(
        '  Run `pikku db generate` to write them down, so the schema stops depending on which services happened to start.'
      )
    }

    if (drift.extraTables.length) {
      logger.info(
        `db check: ${drift.extraTables.length} table(s) in the database that no migration creates:`
      )
      for (const table of drift.extraTables) {
        logger.info(`  ${qualify(table)}`)
      }
      logger.info(
        '  Left alone — a migration cannot know whether these hold data worth keeping.'
      )
      for (const { schema, requires, owner } of drift.skippedRuntimeSchemas) {
        logger.info(
          `  Note: the runtime's '${schema}' tables could not be recognised — it needs '${requires}', which this project does not create. ${owner} owns it.`
        )
      }
    }

    const declared = await computeDeclaredTablesDrift(resolved, addons)
    if (declared.pending || declared.refusals.length > 0) {
      logger.error('db check: the migrations do not cover db/tables.ts:')
      for (const refusal of declared.refusals) logger.error(`  ${refusal}`)
      for (const change of declared.destructive) logger.error(`  ${change}`)
      for (const note of declared.notes) logger.error(`  ${note}`)
      if (declared.pending) {
        logger.error(
          declared.destructive.length > 0
            ? '  Run `pikku db generate --allowDestructive`, then `pikku db migrate`.'
            : '  Run `pikku db generate`, then `pikku db migrate`.'
        )
      }
      throw new CLIError('db/tables.ts is ahead of the migrations')
    }

    if (config.validate?.rules?.[SQLITE_UNENFORCED_RULE] !== 'off') {
      const notice = await declaredSqliteConstraintNotice(resolved, addons)
      if (notice) logger.warn(`db check: ${notice}`)
    }

    if (drift.inSync) {
      logger.info('db check: the database matches its migrations')
      return
    }

    logger.error('db check: the database is behind its migrations:')
    if (drift.missingTables.length) {
      logger.error(
        `  missing tables: ${drift.missingTables.map(qualify).join(', ')}`
      )
    }
    for (const { table, columns } of drift.missingColumns) {
      logger.error(`  ${qualify(table)} missing columns: ${columns.join(', ')}`)
    }
    logger.error('  Run `pikku db migrate` to apply them.')
    throw new Error('database schema is behind its migrations')
  },
})
