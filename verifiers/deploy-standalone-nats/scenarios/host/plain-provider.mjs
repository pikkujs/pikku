// A provider that names its own platform services module (here: none) and so
// does not take the host's --platformServices: what every provider other than
// standalone looks like to the flag.
import { StandaloneProviderAdapter } from '@pikku/deploy-standalone'

class PlainProviderAdapter extends StandaloneProviderAdapter {
  name = 'plain'

  platformServicesModule() {
    return undefined
  }
}

export const createAdapter = (options) => new PlainProviderAdapter(options)
