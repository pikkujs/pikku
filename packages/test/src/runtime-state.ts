import type { TestContext } from 'node:test'
import type { OutboundAdapter } from '@pikku/core/messaging'
import { getAllPackageStates, pikkuState } from '@pikku/core/state'
import { resetFeatures } from './scenario/feature.js'

/**
 * Resets the per-scenario runtime state between test scenarios without touching
 * registered routes, functions, or middleware groups (which are set at module
 * load time and must persist for the whole test run). The caches core builds
 * from those registrations stay valid for the same reason; a test that does
 * change registrations calls `resetPikkuState()`, which empties them.
 *
 * Call this alongside your DB snapshot restore in your Before hook:
 *
 * ```typescript
 * Before(async function() {
 *   await restoreSnapshot()
 *   clearPikkuRuntimeState()
 *   setSingletonServices(bundle.services)
 * })
 * ```
 *
 * Also forgets the scenario features registered through `addFeature`, which
 * live outside `pikkuState` and so outlive `resetPikkuState()`.
 *
 * Only works when NODE_ENV === 'test'. Logs an error and returns otherwise.
 */
export const clearPikkuRuntimeState = (): void => {
  if (process.env.NODE_ENV !== 'test') {
    console.error(
      '[pikku] clearPikkuRuntimeState() must only be called in test environments. Ignoring.'
    )
    return
  }

  resetFeatures()

  for (const packageState of getAllPackageStates().values()) {
    packageState.package.singletonServices = null
  }
}

/** Replace the app's outbound providers for one test. Tests sharing state must run serially. */
export function setTestMessagingProviders(
  t: Pick<TestContext, 'after'>,
  providers: Record<string, OutboundAdapter>
): void {
  const prior = pikkuState(null, 'messaging', 'providers')
  t.after(() => {
    pikkuState(null, 'messaging', 'providers', prior)
  })
  pikkuState(null, 'messaging', 'providers', new Map(Object.entries(providers)))
}
