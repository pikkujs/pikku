import { ConsoleLogger, LocalSecretService } from '@pikku/core/services'
import { JoseJWTService } from '@pikku/jose'
import { pikkuConfig, pikkuServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

// The services are built here, after the deploy entry has built its own, which
// is what an app does and what the mesh signature depends on.
export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const logger = new ConsoleLogger()
    const secrets =
      existingServices?.secrets ??
      new LocalSecretService(existingServices!.variables!)
    const jwt = new JoseJWTService(
      async () => [
        { id: 'mesh', value: (await secrets.getSecret('JWT_KEY')).reveal() },
      ],
      logger
    )
    return { config, logger, secrets, jwt }
  }
)
