// A provider that names a host module by itself, with no --platformServices:
// the in-project file test-host.ts writes while it runs.
import { fileURLToPath } from 'node:url'
import { StandaloneProviderAdapter } from '@pikku/deploy-standalone'

const hostModule = fileURLToPath(
  new URL('./src/in-project-host.ts', import.meta.url)
)

class SelfProviderAdapter extends StandaloneProviderAdapter {
  name = 'self'

  platformServicesModule() {
    return hostModule
  }
}

export const createAdapter = (options) => new SelfProviderAdapter(options)
