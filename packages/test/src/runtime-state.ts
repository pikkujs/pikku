import { getAllPackageStates } from '@pikku/core/state'
import { clearRuntimeCaches } from '@pikku/core/internal/test-kit'

/**
 * Clears all runtime caches between test scenarios without touching registered
 * routes, functions, or middleware groups (which are set at module load time
 * and must persist for the whole test run).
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
 * Only works when NODE_ENV === 'test'. Logs an error and returns otherwise.
 */
export const clearPikkuRuntimeState = (): void => {
  if (process.env.NODE_ENV !== 'test') {
    console.error(
      '[pikku] clearPikkuRuntimeState() must only be called in test environments. Ignoring.'
    )
    return
  }

  clearRuntimeCaches()

  for (const packageState of getAllPackageStates().values()) {
    packageState.package.singletonServices = null
  }
}
