import { startBoundarySpan } from '../boundary-span.js'
import type { CacheService } from '../cache/cache-service.js'
import {
  cacheDecorators,
  cacheDeclarations,
  type TypedCacheService,
} from '../services/typed-cache-service.js'
import type { TraceContext } from '../trace.js'
import type { BoundaryTracing } from './trace-queue-service.js'

type Cache = CacheService | TypedCacheService<any>
type Wire = { trace?: TraceContext }

// Only declared prefixes are safe to export. The first argument to a raw
// cache is a private key. End the span after schema validation.
export function traceCacheService<T extends Cache>(
  service: T,
  wire: Wire,
  tracing: BoundaryTracing
): T {
  const target = (cacheDecorators.get(service)?.target ?? service) as T
  if (!tracing.tracer || tracing.tracer.active === false) return target
  const meta = cacheDeclarations.get(target)
  // A frozen provider can have non-writable own methods. A Proxy over
  // those methods may not substitute a wrapper, so delegate via its prototype.
  const proxy = new Proxy<T>(
    Object.isFrozen(target) ? Object.create(target) : target,
    {
      get(_, property) {
        const cache = target
        const method = Reflect.get(cache, property, cache)
        if (typeof method !== 'function') return method
        if (property !== 'get' && property !== 'set' && property !== 'del') {
          return method.bind(cache)
        }
        return async (...args: unknown[]) => {
          const name = args[0]
          const prefix =
            meta && typeof name === 'string' && Object.hasOwn(meta, name)
              ? name
              : undefined
          const ttl =
            property !== 'set'
              ? undefined
              : meta
                ? prefix && meta[prefix]?.ttl
                : (args[2] as { ttl?: unknown } | undefined)?.ttl
          const span = startBoundarySpan(
            tracing,
            wire,
            'cache.' + property,
            'client',
            {
              'pikku.cache.operation': property,
              ...(prefix && { 'pikku.cache.prefix': prefix }),
              ...(typeof ttl === 'number' &&
                Number.isSafeInteger(ttl) && { 'pikku.cache.ttl': ttl }),
            }
          )
          try {
            const value = await Reflect.apply(method, cache, args)
            span.end(
              undefined,
              property === 'get'
                ? { 'pikku.cache.hit': value !== undefined }
                : undefined
            )
            return value
          } catch (error) {
            span.end({ error })
            throw error
          }
        }
      },
    }
  )
  cacheDecorators.set(proxy, {
    target,
    wrap: (cache) => traceCacheService(cache, wire, tracing),
  })
  return proxy
}
