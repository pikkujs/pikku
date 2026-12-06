---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/redis': patch
'@pikku/cloudflare': patch
'@pikku/deploy-cloudflare': patch
'@pikku/cli': patch
'@pikku/test': patch
---

Adds a typed cache. `defineCache({ prefix, schema, ttl })` from `@pikku/core/cache` is a declaration the inspector checks at build time; `pikku` generates a `TypedCacheService` from every declaration, so `cache.get('prefix', key)`, `cache.set('prefix', key, value)` and `cache.del('prefix', key)` are typed and use the declared ttl. There is no in-process fallback: `createSingletonServices` constructs the typed service over a backend. A `CacheService` ttl is whole seconds with a 60 second minimum on every backend; a shorter one is refused, never rounded up. `InMemoryCacheService` (`config.cache.maxEntries`, or the `PIKKU_CACHE_MAX_ENTRIES` variable; the Kysely cache honours both too), `KyselyCacheService`, `RedisCacheService` and `CloudflareKVCacheService` back it; the Kysely one sweeps expired rows every minute. `pikku dev` uses the Kysely cache when the project has a database and an in-memory one otherwise, and a Cloudflare unit that destructures `cache` gets a KV-backed one.
