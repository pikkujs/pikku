import { pikkuConfig, pikkuServices } from '#pikku/setup'
import { LocalVariablesService } from '@pikku/core/services'
import Database from 'better-sqlite3'
import { Kysely, SqliteDialect } from 'kysely'
import type { KyselyPikkuDB } from '@pikku/kysely'
import path from 'node:path'
import { auth } from './auth.js'

const databaseFile =
  new LocalVariablesService().get<string>('BETTER_AUTH_DB_FILE') ??
  path.join(process.cwd(), '.better-auth.sqlite')
const database = new Database(databaseFile)
const kysely = new Kysely<KyselyPikkuDB>({
  dialect: new SqliteDialect({ database }),
})

export const createConfig = pikkuConfig(async (variables) => {
  const port = Number(variables?.get('PORT') ?? '3121')
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${variables?.get('PORT')}`)
  }

  return {
    port,
    hostname: '127.0.0.1',
  }
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const { variables, secrets, logger, schema } = existingServices

    await secrets.setSecret(
      'BETTER_AUTH_SECRET',
      'verifier-start-better-auth-secret-32'
    )

    let authPromise: Promise<Awaited<ReturnType<typeof auth>>> | undefined

    const singletonServices = {
      config,
      variables,
      secrets,
      logger,
      schema,
      kysely,
      auth: async () => {
        authPromise ??= Promise.resolve(auth(singletonServices as any))
        return await authPromise
      },
    }

    return singletonServices
  }
)
