import { existsSync } from 'fs'
import { join } from 'path'
import {
  LocalVariablesService,
  type VariablesService,
} from '@pikku/core/services'
import { callUserCreateConfig } from '../../utils/call-user-create-config.js'
import { loadUserModule } from './load-user-project.js'
import { findConfigFactoryFile } from '../../utils/project-packages.js'
import { applyDatabaseUrl, type RunningDbConfig } from '../db/database-url.js'

export interface UserConfigShape {
  sqliteDb?: string
  postgresUrl?: string
  [key: string]: unknown
}

interface LoadOptions {
  config: { rootDir: string; sourceDirs: string[]; runtimeDir?: string }
  logger: { error: (msg: string) => void; warn: (msg: string) => void }
  /** Called when the config could not be read and a default stood in for it. */
  onFallback?: () => void
}

export async function loadUserConfigForDb(
  options: LoadOptions
): Promise<UserConfigShape | null> {
  const { config, logger } = options
  const hasSqliteDbAssets = existsSync(join(config.rootDir, 'db', 'sqlite'))
  const hasPostgresDbAssets = existsSync(join(config.rootDir, 'db', 'postgres'))
  const hasConventionalDbAssets = hasSqliteDbAssets || hasPostgresDbAssets

  const getFallbackConfig = (): UserConfigShape | null => {
    options.onFallback?.()
    if (hasSqliteDbAssets) {
      // The conventional sqlite file lives in the runtime directory, as
      // resolveDb puts it.
      return {
        sqliteDb: join(
          config.runtimeDir ?? join(config.rootDir, '.pikku-runtime'),
          'dev.db'
        ),
      }
    }
    if (hasPostgresDbAssets) return {}
    return null
  }

  const configFactoryFile = findConfigFactoryFile(
    config.rootDir,
    config.sourceDirs
  )
  if (!configFactoryFile) {
    if (hasConventionalDbAssets) {
      return getFallbackConfig()
    }
    logger.error('createConfig must be defined in your project')
    return null
  }

  let configModule: Record<string, any>
  try {
    configModule = await loadUserModule(configFactoryFile)
  } catch (error: any) {
    if (hasConventionalDbAssets) {
      logger.warn(
        `Falling back to default local db config because '${configFactoryFile}' could not be loaded: ${error.message}`
      )
      return getFallbackConfig()
    }
    throw error
  }

  const userCreateConfig = configModule.createConfig
  if (typeof userCreateConfig !== 'function') {
    if (hasConventionalDbAssets) {
      logger.warn(
        `Falling back to default local db config because '${configFactoryFile}' does not export createConfig`
      )
      return getFallbackConfig()
    }
    logger.error(
      `Expected 'createConfig' in '${configFactoryFile}' to be a function`
    )
    return null
  }
  return (await callUserCreateConfig(
    userCreateConfig,
    new LocalVariablesService()
  )) as UserConfigShape
}

/** The database a command works on: `DATABASE_URL`, then the project's config. */
export async function loadRunningDbConfig({
  variables,
  ...options
}: LoadOptions & {
  variables: Pick<VariablesService, 'get'>
}): Promise<RunningDbConfig | null> {
  const userConfig = await loadUserConfigForDb(options)
  if (!userConfig) return null
  const running = await applyDatabaseUrl(userConfig, variables)
  // `pikku dev` leaves a libsql or https address to the app. A command has
  // nothing to open there, and must not fall back to a database nobody named.
  if (
    (await variables.get('DATABASE_URL')) &&
    !running.postgresUrl &&
    !running.sqliteDb
  ) {
    throw new Error(
      'DATABASE_URL names a remote database this command cannot open. Use a postgres:// URL or a path to a SQLite file, or unset it to work on the database in createConfig.'
    )
  }
  return running
}
