import { pikkuPlatformServices } from '@pikku/core/lifecycle'

/**
 * A host's platform services for the verifier: `hostTag` reaches the app only
 * when `pikku dev` was started with this module, so a scenario that reads it
 * shows whether `pikku scenario run --spawn` forwarded `--platform-services`.
 */
export const createPlatformServices = pikkuPlatformServices<{
  hostTag: { tag: string }
}>((env) => ({
  hostTag: { tag: env.PIKKU_HOST_TAG ?? 'unset' },
}))
