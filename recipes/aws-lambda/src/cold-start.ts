import type {
  Config,
  SingletonServices,
} from '../../functions/types/application-types.d.js'
import { createSingletonServices } from '../../functions/src/services.js'
import { createConfig } from '../../functions/src/config.js'
import { createLambdaSecrets } from './secrets.js'

let config: Config
let singletonServices: SingletonServices

export const coldStart = async () => {
  if (!config) {
    config = await createConfig()
  }
  if (!singletonServices) {
    singletonServices = await createSingletonServices(config, {
      secrets: createLambdaSecrets(config),
    })
  }
  return singletonServices
}
