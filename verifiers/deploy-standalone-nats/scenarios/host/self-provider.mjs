// A provider that names a host module by itself, with no --platformServices:
// the in-project file test-host.ts writes while it runs. Named relative to the
// unit directory the generated entry is written in, as a provider may.
import { StandaloneProviderAdapter } from '@pikku/deploy-standalone'

class SelfProviderAdapter extends StandaloneProviderAdapter {
  name = 'self'

  platformServicesModule() {
    return '../../../src/in-project-host.ts'
  }
}

export const createAdapter = (options) => new SelfProviderAdapter(options)
