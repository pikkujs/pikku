import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { CacheService } from '../cache/cache-service.js'

/** Generated metadata for one declared cache. */
export type CacheMeta = {
  /** Seconds. */
  ttl: number
  /**
   * A thunk, because the generated file and the file declaring the schema
   * import each other: reading the schema while the modules are still
   * initializing throws, and deferring it to first use keeps the cycle
   * harmless.
   */
  schema: () => StandardSchemaV1
}

// Internal only. A per-invocation decorator belongs on the outermost
// service, even when generated code constructs another typed cache.
export const cacheDecorators = new WeakMap<
  object,
  {
    target: CacheService | TypedCacheService<any>
    wrap<T extends TypedCacheService<any>>(service: T): T
  }
>()
export const cacheDeclarations = new WeakMap<
  object,
  Record<string, CacheMeta>
>()

/**
 * The `cache` service as a project sees it: every call names a cache declared
 * with `defineCache`, so the value is typed and the ttl is the declared one.
 * Keys are stored as `<prefix>:<key>` on the wrapped `CacheService`.
 *
 * A stored value that no longer matches its schema reads as a miss and is left
 * in place, so changing the type needs no migration: the next `set` overwrites.
 * What is stored is the schema's input side, so what is read back is always
 * accepted again.
 *
 * It is not itself a `CacheService`, whose calls take a ttl. Given a
 * `TypedCacheService`, as `existingServices.cache` is typed, it wraps the
 * backend underneath rather than prefixing twice.
 */
/** What one cache accepts on `set` (the schema's input) and returns from `get` (its output). */
export type CacheEntryTypes = { input: unknown; output: unknown }

export class TypedCacheService<
  TMap extends { [K in keyof TMap]: CacheEntryTypes } = Record<
    string,
    CacheEntryTypes
  >,
> {
  private backend: CacheService

  constructor(
    backend: CacheService | TypedCacheService<any>,
    private cachesMeta: Record<string, CacheMeta>
  ) {
    const decorator = cacheDecorators.get(backend)
    this.backend = TypedCacheService.backendOf(decorator?.target ?? backend)
    cacheDeclarations.set(this, cachesMeta)
    if (decorator) return decorator.wrap(this)
  }

  /** The backend under a typed service, or `cache` itself when it is one. */
  static backendOf(cache: CacheService | TypedCacheService<any>): CacheService {
    return cache instanceof TypedCacheService ? cache.backend : cache
  }

  /** The value under `key`, or `undefined` when it is missing, expired or no longer matches the schema. */
  async get<K extends keyof TMap & string>(
    prefix: K,
    key: string
  ): Promise<TMap[K]['output'] | undefined> {
    const { schema } = this.metaOf(prefix)
    const stored = await this.backend.get(keyOf(prefix, key))
    if (stored === undefined) return undefined
    const result = await schema()['~standard'].validate(stored)
    return result.issues ? undefined : (result.value as TMap[K]['output'])
  }

  /** Stores `value` for the declared ttl. @throws TypeError when it does not match the schema. */
  async set<K extends keyof TMap & string>(
    prefix: K,
    key: string,
    value: TMap[K]['input']
  ): Promise<void> {
    const { schema, ttl } = this.metaOf(prefix)
    const result = await schema()['~standard'].validate(value)
    if (result.issues) {
      const [issue] = result.issues
      const path = issue!.path?.map((p) =>
        String(typeof p === 'object' ? p.key : p)
      )
      throw new TypeError(
        `Cache '${prefix}' value does not match its schema: ${issue!.message}${path?.length ? ` (at ${path.join('.')})` : ''}`
      )
    }
    await this.backend.set(keyOf(prefix, key), value, { ttl })
  }

  async del<K extends keyof TMap & string>(
    prefix: K,
    key: string
  ): Promise<void> {
    this.metaOf(prefix)
    await this.backend.del(keyOf(prefix, key))
  }

  private metaOf(prefix: string): CacheMeta {
    const meta = this.cachesMeta[prefix]
    if (!meta) {
      throw new TypeError(`Cache '${prefix}' is not declared with defineCache`)
    }
    return meta
  }
}

const keyOf = (prefix: string, key: string): string => {
  if (typeof key !== 'string' || key === '') {
    throw new TypeError(`Cache '${prefix}' keys must be non-empty strings`)
  }
  return `${prefix}:${key}`
}
