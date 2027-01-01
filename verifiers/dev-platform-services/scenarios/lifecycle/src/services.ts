import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const createConfig = pikkuConfig(async () => {
  return {}
})

// `hostTag` is only there when the host passed a platform services module.
export const createSingletonServices = pikkuServices(
  async (config, existingServices): Promise<RequiredSingletonServices> => {
    const { variables, secrets, logger, schema } = existingServices
    const { hostTag } = existingServices as { hostTag?: unknown }

    return {
      config,
      secrets,
      logger,
      variables,
      schema,
      messaging: existingServices.messaging,
      ...(hostTag ? { hostTag } : {}),
    } as RequiredSingletonServices
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
