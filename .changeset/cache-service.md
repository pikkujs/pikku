---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/redis': patch
'@pikku/cloudflare': patch
'@pikku/deploy-cloudflare': patch
'@pikku/cli': patch
'@pikku/test': patch
---

Adds a typed cache. `defineCache({ prefix, schema, ttl })` from `@pikku/core/cache` gives `get`, `set` and `del` over a `cache` service, which defaults to an in-process LRU (`config.cache.maxEntries`, or the `PIKKU_CACHE_MAX_ENTRIES` variable; the Kysely cache honours both too, and a variables service that returns a promise is awaited). `KyselyCacheService`, `RedisCacheService` and `CloudflareKVCacheService` back it; the Kysely one sweeps expired rows every minute. `pikku dev` uses the Kysely cache when the project has a database, and a Cloudflare unit that destructures `cache` gets a KV-backed one.
