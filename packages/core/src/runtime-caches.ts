import type { PikkuWiringTypes } from './types/core.types.js'
import type { CorePikkuMiddleware } from './middleware/middleware.types.js'
import type {
  CorePermissionGroup,
  CorePikkuPermission,
} from './function/functions.types.js'
import type { CorePikkuChannelMiddleware } from './wirings/channel/channel.types.js'

/**
 * The memoizations built from the registry in `pikkuState`. They live here, in
 * a module that imports nothing at run time, so `resetPikkuState()` can empty
 * them without importing the modules that import it, and without those modules
 * registering themselves as import-time side effects.
 */
export const newMiddlewareCache = (): Map<
  string,
  readonly CorePikkuMiddleware[]
> => new Map()

export const middlewareCache: Record<
  PikkuWiringTypes,
  Map<string, readonly CorePikkuMiddleware[]>
> = {
  http: newMiddlewareCache(),
  rpc: newMiddlewareCache(),
  channel: newMiddlewareCache(),
  queue: newMiddlewareCache(),
  scheduler: newMiddlewareCache(),
  trigger: newMiddlewareCache(),
  mcp: newMiddlewareCache(),
  agent: newMiddlewareCache(),
  cli: newMiddlewareCache(),
  workflow: newMiddlewareCache(),
  messaging: newMiddlewareCache(),
}

export const globalPermissionsCache: Record<
  string,
  readonly (CorePermissionGroup | CorePikkuPermission)[]
> = Object.create(null)

export const channelMiddlewareCache: Record<
  string,
  readonly CorePikkuChannelMiddleware[]
> = {}

export const clearMiddlewareCache = () => {
  for (const key of Object.keys(middlewareCache) as PikkuWiringTypes[]) {
    middlewareCache[key] = newMiddlewareCache()
  }
}

export const clearPermissionsCache = () => {
  for (const key of Object.keys(globalPermissionsCache)) {
    delete globalPermissionsCache[key]
  }
}

export const clearChannelMiddlewareCache = () => {
  for (const key of Object.keys(channelMiddlewareCache)) {
    delete channelMiddlewareCache[key]
  }
}

export const clearRuntimeCaches = () => {
  clearMiddlewareCache()
  clearPermissionsCache()
  clearChannelMiddlewareCache()
}
