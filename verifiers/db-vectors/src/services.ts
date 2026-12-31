import { pikkuConfig, pikkuServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

/**
 * `kysely` is the one the standalone entry opens — with the sqlite-vec
 * extension loaded — and hands over, as a hosted runtime would.
 */
export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const { variables, secrets, logger, schema } = existingServices
    const kysely = existingServices?.kysely
    if (!kysely) throw new Error('This app needs the kysely its host opens.')

    return { config, secrets, logger, variables, schema, kysely }
  }
)
