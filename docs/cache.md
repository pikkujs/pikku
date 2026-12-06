# Cache

A cache holds values that are costly to compute and fine to lose. Every entry expires, so no backend grows without bound. Values are JSON: what you read back is what `JSON.parse(JSON.stringify(value))` gives, on every backend (a `Date` comes back as an ISO string).

## `defineCache`

```typescript
import { z } from 'zod'
import { defineCache } from '@pikku/core/cache'

export const categoriesCache = defineCache({
  prefix: 'categories',
  schema: ListCategoriesOutput, // any Standard Schema, such as zod
  ttl: '5min', // '30s', '1hour', ... or milliseconds
})

export const listCategories = pikkuSessionlessFunc({
  func: async ({ cache, kysely }) => {
    const cached = await categoriesCache.get(cache, 'all')
    if (cached) return cached
    const categories = await kysely.selectFrom('category').selectAll().execute()
    await categoriesCache.set(cache, 'all', categories)
    return categories
  },
})
```

Keys are `<prefix>:<key>`. The prefix may hold letters, digits, `.`, `_` and `-`. `set` takes an optional `{ ttl }` to override the default for one entry, and `del` removes an entry.

A handle takes the `cache` service as its first argument, so a function destructures `{ cache }` and a deploy knows it needs one. `undefined` uses the in-process default.

### Validation

`set` checks the value against the schema and throws a `TypeError` if it does not match. `get` checks what it reads: a stored value that no longer matches reads as a miss and is left in place, so changing a type needs no migration. The next `set` overwrites it. The schema's input side is stored, so transforms and defaults apply on `get`.

## The `cache` service

Without a `cache` service, an in-process LRU is used. It is right for one process and for dev, and wrong across instances. `config.cache.maxEntries` (default 10,000) sets how many entries it keeps, and the `PIKKU_CACHE_MAX_ENTRIES` variable (read from the `variables` service) overrides it. The Kysely cache applies the same limit when it sweeps.

`pikku dev` uses the Kysely cache when the project has a database.

Set `cache` in `createSingletonServices` for anything shared:

| Backend                    | Use it when                                     |
| -------------------------- | ----------------------------------------------- |
| `KyselyCacheService`       | The app already has a database: the easy start. |
| `RedisCacheService`        | Hot keys, many writers, several instances.      |
| `CloudflareKVCacheService` | The app runs on Workers.                        |

### Kysely

```typescript
const cache = new KyselyCacheService(kysely)
await cache.init()
```

Rows live in `pikku_cache` with an expiry in epoch milliseconds. An expired row reads as a miss and is deleted when read. `init()` also starts a sweep once a minute (`sweepIntervalMs` constructor option) that deletes every expired row, then the rows closest to expiry beyond `maxEntries`. The timer does not keep the process alive and `stop()` ends it (the server stops singleton services on shutdown). `deleteExpired()` runs one sweep and returns how many rows it deleted.

On MySQL the key is `varchar(255)`, so a key over 255 characters fails at insert. Move to Redis or KV once keys get hot or many writers share them.

### Redis

```typescript
const cache = new RedisCacheService(redis)
```

Eviction is Redis's `maxmemory-policy`, which Pikku does not set. Use `volatile-lru` (or `volatile-ttl`): every cache key has a TTL, so only cache keys are evicted, never the workflow, session or lease keys a shared Redis also holds. `allkeys-lru` is safe only on a Redis dedicated to the cache.

### Cloudflare KV

A unit whose functions destructure `cache` gets `services.cache = new CloudflareKVCacheService(env.KV)` in its worker entry. KV expires entries itself, with these limits:

- The minimum TTL is 60 seconds; a shorter TTL is rounded up.
- It is eventually consistent: another location can read an old value, or a deleted key, for up to about 60 seconds.
- About one write per second per key; keys up to 512 bytes; values up to 25 MiB.
