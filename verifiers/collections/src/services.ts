import type { Kysely } from 'kysely'
import type { DB } from '#pikku/db/schema.gen.js'
import { pikkuConfig, pikkuServices } from '#pikku/setup'
import {
  ConsoleLogger,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const logger = new ConsoleLogger()
    const variables = existingServices?.variables ?? new LocalVariablesService()
    const kysely = existingServices?.kysely
    if (!kysely) throw new Error('This app needs the kysely its host opens.')
    return {
      config,
      logger,
      variables,
      secrets: existingServices?.secrets ?? new LocalSecretService(variables),
      schema: new CFWorkerSchemaService(logger),
      kysely: kysely as Kysely<DB>,
    }
  }
)
