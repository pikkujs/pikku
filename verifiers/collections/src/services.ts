import type { Kysely } from 'kysely'
import type { DB } from '#pikku/db/schema.gen.js'
import { pikkuConfig, pikkuServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const { logger, variables, secrets, schema } = existingServices
    const kysely = existingServices?.kysely
    if (!kysely) throw new Error('This app needs the kysely its host opens.')
    return {
      config,
      logger,
      variables,
      secrets,
      schema,
      kysely: kysely as Kysely<DB>,
    }
  }
)
