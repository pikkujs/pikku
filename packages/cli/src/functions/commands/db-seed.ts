import { LocalSecretService } from '@pikku/core/services'
import { resolve } from 'node:path'
import { pikkuSessionlessFunc } from '#pikku/function'
import {
  assertLocalDatabase,
  resolveDb,
  devSeed,
  firstTableWithRows,
  seedFromFolder,
} from '../db/local-db.js'
import { loadRunningDbConfig } from './db-shared.js'
import {
  backendForContent,
  createLocalContent,
  type ContentSettings,
} from '../../server/local-content-config.js'

/**
 * Apply the dev seed (`db/<engine>-dev-seed.sql`) to the current database,
 * without wiping it. Only an empty database is seeded: the file is plain
 * `INSERT`s, so a second run would duplicate or fail. `pikku db reset` is the
 * way back to empty.
 *
 * `--from <folder>` seeds records instead: one `<table>.json` per table. That
 * path skips records whose slug exists, so it also runs on a database that
 * already has rows.
 */
export const dbSeed = pikkuSessionlessFunc<
  { from?: string; tables?: string },
  void
>({
  remote: true,
  func: async ({ logger, config, variables }, { from, tables }) => {
    if (String(await variables.get('NODE_ENV')) === 'production') {
      logger.error(
        'pikku db seed refused: NODE_ENV=production. This command only runs in dev.'
      )
      throw new Error('pikku db seed refused: NODE_ENV=production')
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
        'pikku db seed: no database configured — set sqliteDb or postgresUrl in your createConfig.'
      )
      throw new Error('no database configured')
    }
    if (userConfig.fromEnvironment) assertLocalDatabase(resolved, 'seed')
    const filled = from ? undefined : await firstTableWithRows(resolved)
    if (filled) {
      const message = `pikku db seed refused: ${filled} already has rows. Seeding only works on an empty database; run pikku db reset to start again.`
      logger.error(message)
      throw new Error(message)
    }
    if (from) {
      const allowed = (tables ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
      if (!allowed.length) {
        const message =
          'pikku db seed --from needs --tables <table,table>: the tables the folder may write. A folder is data and does not choose where it goes.'
        logger.error(message)
        throw new Error(message)
      }
      // The same local storage `pikku dev` hands the app, so a picture lands
      // where the running app will read it.
      const { localContent } = await createLocalContent(
        {
          appContent: userConfig.content as ContentSettings | undefined,
          rootContent: config.content,
          backendContent: backendForContent(
            config.backends,
            config.backend,
            'pikku db seed'
          ).content,
          rootDir: config.rootDir,
          runtimeDir: config.runtimeDir,
          server: '',
        },
        logger,
        new LocalSecretService(variables)
      )
      const out = await seedFromFolder(
        resolved,
        resolve(config.rootDir, from),
        { tables: allowed, content: localContent }
      )
      for (const file of Object.keys(out.created))
        logger.info(
          `db seed: ${file}: ${out.created[file]} created, ${out.skipped[file]} skipped`
        )
      return
    }
    const result = await devSeed(resolved)
    logger.info(
      result.applied
        ? `db seed: seeded ${resolved.devSeedFile} (${result.bytes} bytes)`
        : `db seed: no dev seed applied (${resolved.devSeedFile} not found)`
    )
  },
})
