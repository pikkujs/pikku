/**
 * The declaration {@link defineCache} takes: a namespace of cache entries with
 * the shape of a value and how long it lives.
 */
export type CoreCache<S = unknown> = {
  /** Namespaces every key: `<prefix>:<key>`. Letters, digits, `.`, `_`, `-`. Generated into `CachesMap`, so it is what `cache.get` autocompletes. */
  prefix: string
  /** The shape of a value. A stored value that no longer matches it reads as a miss. */
  schema: S
  /** How long an entry lives: a duration (`'5min'`, `'1hour'`) or whole seconds. At least 60 seconds. */
  ttl: string | number
  /** What the cache holds, for people reading the project. */
  description?: string
}

/** A cache declaration as recorded in generated meta, with the schema replaced by its name. */
export type CacheDefinitionMeta = {
  prefix: string
  /** Seconds, normalised by the inspector. */
  ttl: number
  schema: string
  description?: string
  sourceFile?: string
}

/** Cache declarations collected by the CLI, keyed by prefix. */
export type CacheDefinitionsMeta = Record<string, CacheDefinitionMeta>

/** Cache declarations as the inspector found them, before de-duplication. */
export type CacheDefinitions = CacheDefinitionMeta[]

/**
 * Declares a typed, namespaced cache. The inspector checks it at build time and
 * the CLI generates a `TypedCacheService` from every declaration, which is what
 * makes `cache.get('prefix', key)` return the schema's type.
 *
 * @example snippet: cache
 */
export const defineCache = <S>(_config: CoreCache<S>): void => {}
