import type {
  CoreSingletonServices,
  PikkuWiringTypes,
} from './types/core.types.js'
import type {
  CorePikkuMiddleware,
  CorePikkuMiddlewareGroup,
  MiddlewareMetadata,
  MiddlewarePriority,
} from './middleware/middleware.types.js'
import { pikkuState } from './pikku-state.js'
import { clearMiddlewareCache, middlewareCache } from './runtime-caches.js'
import { freezeDedupe, getTagGroups } from './utils.js'

const PRIORITY_ORDER: Record<MiddlewarePriority, number> = {
  highest: 0,
  high: 1,
  medium: 2,
  low: 3,
  lowest: 4,
}

const getMiddlewarePriority = (fn: CorePikkuMiddleware<any, any>): number => {
  const priority = (
    fn as CorePikkuMiddleware<any, any> & { __priority?: MiddlewarePriority }
  ).__priority
  return PRIORITY_ORDER[priority ?? 'medium']
}

const sortByPriority = (
  middlewares: CorePikkuMiddleware<any, any>[]
): CorePikkuMiddleware<any, any>[] => {
  return middlewares.sort(
    (a, b) => getMiddlewarePriority(a) - getMiddlewarePriority(b)
  )
}

/**
 * Runs `middlewares` as an onion around `main`, ordered by priority (stable
 * within a priority), and returns `main`'s result. A middleware that does not
 * call `next` stops the chain: `main` is never run and the result is
 * `undefined`. `servicesFor` picks the services one middleware is handed;
 * without it every middleware gets `services`. `wireFor` does so for the wire.
 * @internal
 */
export const runMiddleware = async <
  Middleware extends CorePikkuMiddleware<any, any>,
>(
  services: Parameters<Middleware>[0],
  wire: Parameters<Middleware>[1],
  middlewares: readonly Middleware[],
  main?: () => Promise<unknown>,
  servicesFor?: (middleware: Middleware) => Parameters<Middleware>[0],
  wireFor?: (middleware: Middleware) => Parameters<Middleware>[1]
): Promise<unknown> => {
  const sorted = isSortedByPriority(middlewares)
    ? middlewares
    : ([...middlewares].sort(
        (a, b) => getMiddlewarePriority(a) - getMiddlewarePriority(b)
      ) as readonly Middleware[])
  let result: any
  const dispatch = async (index: number): Promise<any> => {
    if (sorted && index < sorted.length) {
      const middleware = sorted[index]!
      return await middleware(
        servicesFor ? servicesFor(middleware) : services,
        wireFor ? wireFor(middleware) : wire,
        () => dispatch(index + 1)
      )
    } else if (main) {
      result = await main()
    }
  }
  await dispatch(0)
  return result
}

const isSortedByPriority = (
  middlewares: readonly CorePikkuMiddleware<any, any>[]
): boolean => {
  for (let i = 1; i < middlewares.length; i++) {
    if (
      getMiddlewarePriority(middlewares[i]) <
      getMiddlewarePriority(middlewares[i - 1])
    ) {
      return false
    }
  }
  return true
}

/**
 * Registers tag-scoped middleware for any wiring carrying the tag. Wrap in a
 * factory (`export const x = () => addTagMiddleware(...)`) for tree-shaking.
 */
export const addTagMiddleware = <PikkuMiddleware extends CorePikkuMiddleware>(
  tag: string,
  middleware: CorePikkuMiddlewareGroup,
  packageName: string | null = null
): CorePikkuMiddlewareGroup => {
  const tagGroups = pikkuState(packageName, 'middleware', 'tagGroup')
  const existing = tagGroups[tag] as CorePikkuMiddleware[] | undefined
  tagGroups[tag] = existing
    ? [...existing, ...(middleware as CorePikkuMiddleware[])]
    : middleware
  return middleware
}

/**
 * Registers wire-agnostic global middleware, which runs at the top of every
 * wiring's chain — before wire-, tag- and function-level entries.
 */
export const addGlobalMiddleware = <
  PikkuMiddleware extends CorePikkuMiddleware,
>(
  middleware: CorePikkuMiddlewareGroup,
  packageName: string | null = null
): CorePikkuMiddlewareGroup => {
  const state = pikkuState(
    packageName,
    'middleware',
    'global'
  ) as unknown as CorePikkuMiddlewareGroup
  ;(state as CorePikkuMiddleware[]).push(
    ...(middleware as CorePikkuMiddleware[])
  )
  return middleware
}

/**
 * Whether a middleware around an addon's function is one of the application's
 * globals or HTTP groups.
 */
const isAppMiddleware = (): ((middleware: CorePikkuMiddleware) => boolean) => {
  const appGroups: readonly (readonly unknown[])[] = [
    pikkuState(null, 'middleware', 'global'),
    ...Object.values(pikkuState(null, 'middleware', 'httpGroup')),
  ]
  return (middleware) => appGroups.some((group) => group.includes(middleware))
}

/**
 * The wire each middleware around an addon's function is handed: `appWire` for
 * the application's own, and the addon's for everything else. `fromApp` are
 * those of the application's own route.
 * @internal
 */
export const wireForAddonMiddleware = <Wire>(
  addonWire: Wire,
  appWire: Wire,
  fromApp: readonly CorePikkuMiddleware[]
): ((middleware: CorePikkuMiddleware) => Wire) => {
  const isApp = isAppMiddleware()
  const tagged = Object.values(pikkuState(null, 'middleware', 'tagGroup'))
  return (middleware) =>
    isApp(middleware) ||
    fromApp.includes(middleware) ||
    tagged.some((group) => (group as readonly unknown[]).includes(middleware))
      ? appWire
      : addonWire
}

/**
 * The services each middleware around an addon's function is handed. The
 * application's own globals and HTTP groups get the application's services;
 * everything else gets the addon's. `callerServices` stand in until the
 * application's are registered.
 * See `app-global-middleware-gets-the-app-services.md`.
 * @internal
 */
export const servicesForAddonMiddleware = (
  addonServices: CoreSingletonServices,
  callerServices: CoreSingletonServices
): ((middleware: CorePikkuMiddleware) => CoreSingletonServices) => {
  const isApp = isAppMiddleware()
  // A call made from inside an addon carries that addon's services, so the
  // application's are read from its own state.
  const appServices =
    pikkuState(null, 'package', 'singletonServices') ?? callerServices
  return (middleware) => (isApp(middleware) ? appServices : addonServices)
}

/**
 * Wire-level middleware by name, from the namespace of the package whose
 * metadata named it — the same namespace its tag and HTTP groups resolve from
 * — and then from the application's, which is never narrower.
 */
const getMiddlewareByName = (
  name: string,
  packageName: string | null
): CorePikkuMiddleware | undefined => {
  const own = pikkuState(packageName, 'misc', 'middleware')[name]?.[0]
  if (own || packageName === null) return own
  return pikkuState(null, 'misc', 'middleware')[name]?.[0]
}

/**
 * Per-wire-type cap on the memoized middleware chains. The cache key is the
 * wire id, which for an RPC is the requested function name — and a name can
 * carry attacker-influenced version/alias suffixes that still resolve. Left
 * unbounded, a caller could grow the map without limit and exhaust memory. It
 * is a pure memoization, so evicting the oldest entry and recomputing on the
 * next miss is free of correctness cost. The cap sits well above any realistic
 * function count.
 */
const MIDDLEWARE_CACHE_MAX = 4096

const cacheGet = (
  wireType: PikkuWiringTypes,
  uid: string
): readonly CorePikkuMiddleware[] | undefined => {
  const cache = middlewareCache[wireType]
  const hit = cache.get(uid)
  if (hit !== undefined) {
    // Refresh recency: delete + re-set moves the key to the end (LRU).
    cache.delete(uid)
    cache.set(uid, hit)
  }
  return hit
}

const cacheSet = (
  wireType: PikkuWiringTypes,
  uid: string,
  value: readonly CorePikkuMiddleware[]
): readonly CorePikkuMiddleware[] => {
  const cache = middlewareCache[wireType]
  cache.set(uid, value)
  if (cache.size > MIDDLEWARE_CACHE_MAX) {
    // Evict the least-recently-used entry (Map iteration is insertion order).
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return value
}

export { clearMiddlewareCache }
/** The per-wire-type entry cap. Exposed so the boundedness invariant is testable. */
export const MIDDLEWARE_CACHE_MAX_ENTRIES = MIDDLEWARE_CACHE_MAX

/** Current number of cached chains for a wire type. Test/observability only. */
export const middlewareCacheSize = (wireType: PikkuWiringTypes): number =>
  middlewareCache[wireType].size

export const combineMiddleware = (
  wireType: PikkuWiringTypes,
  uid: string,
  {
    wireInheritedMiddleware,
    wireMiddleware,
    funcInheritedMiddleware,
    funcMiddleware,
    packageName = null,
  }: {
    wireInheritedMiddleware?: MiddlewareMetadata[]
    wireMiddleware?: CorePikkuMiddleware[]
    funcInheritedMiddleware?: MiddlewareMetadata[]
    funcMiddleware?: CorePikkuMiddleware[]
    packageName?: string | null
  } = {}
): readonly CorePikkuMiddleware[] => {
  // A wire id is only unique within its package: an addon's `getUser` and the
  // application's are different functions with different gates.
  const cacheKey = packageName === null ? uid : `${packageName}\0${uid}`
  const cached = cacheGet(wireType, cacheKey)
  if (cached) {
    return cached
  }

  const resolved: CorePikkuMiddleware[] = []

  // Global middleware is application-wide, so the root namespace always
  // applies — an addon's function still runs inside the host application.
  // See `global-middleware-resolves-from-the-root-namespace-too.md`.
  for (const ns of packageName === null ? [null] : [null, packageName]) {
    const globals = pikkuState(
      ns,
      'middleware',
      'global'
    ) as unknown as CorePikkuMiddleware[]
    if (globals && globals.length > 0) {
      resolved.push(...globals)
    }
  }

  if (wireInheritedMiddleware) {
    for (const meta of wireInheritedMiddleware) {
      if (meta.type === 'http') {
        // Only the application wires HTTP routes, so the pattern is its own.
        const group = pikkuState(null, 'middleware', 'httpGroup')[meta.route]
        if (group) {
          // At runtime, all factories should be resolved to middleware
          resolved.push(...(group as CorePikkuMiddleware[]))
        }
      } else if (meta.type === 'tag') {
        const groups = getTagGroups(
          pikkuState(packageName, 'middleware', 'tagGroup'),
          meta.tag
        )
        for (const group of groups) {
          resolved.push(...(group as CorePikkuMiddleware[]))
        }
      } else if (meta.type === 'wire') {
        const middleware = getMiddlewareByName(meta.name, packageName)
        if (middleware) {
          resolved.push(middleware)
        }
      }
    }
  }

  if (wireMiddleware) {
    resolved.push(...wireMiddleware)
  }

  // Only tags here; wire middleware is resolved via wireInheritedMiddleware.
  if (funcInheritedMiddleware) {
    for (const meta of funcInheritedMiddleware) {
      if (meta.type === 'tag') {
        const groups = getTagGroups(
          pikkuState(packageName, 'middleware', 'tagGroup'),
          meta.tag
        )
        for (const group of groups) {
          resolved.push(...(group as CorePikkuMiddleware[]))
        }
      }
    }
  }

  if (funcMiddleware) {
    resolved.push(...funcMiddleware)
  }

  sortByPriority(resolved)
  return cacheSet(
    wireType,
    cacheKey,
    freezeDedupe(resolved) as readonly CorePikkuMiddleware[]
  )
}
