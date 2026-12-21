# Cache

A cache holds values that are costly to compute and fine to lose. Every entry expires, so no backend grows without bound. Values are JSON: what you read back is what `JSON.parse(JSON.stringify(value))` gives, on every backend (a `Date` comes back as an ISO string).

## `defineCache`

```typescript
import { z } from 'zod'
import { defineCache } from '#pikku/caches'

defineCache({
  prefix: 'categories',
  schema: ListCategoriesOutput, // any Standard Schema, such as zod
  ttl: '5min', // '1hour', '1day', ... or whole seconds; at least 60 seconds
})

export const listCategories = pikkuSessionlessFunc({
  func: async ({ cache, kysely }) => {
    const cached = await cache.get('categories', 'all')
    if (cached) return cached
    const categories = await kysely.selectFrom('category').selectAll().execute()
    await cache.set('categories', 'all', categories)
    return categories
  },
})
```

`defineCache` is a declaration: it does nothing at runtime. `pikku` reads every declaration at build time and generates a `TypedCacheService` (`.pikku/caches/pikku-caches.gen.ts`) whose `get`, `set` and `del` take a declared prefix, so the value is typed and the ttl is the declared one. There is no per-call ttl. `set` takes the schema's input type and `get` returns its output type.

The build refuses a declaration whose prefix is not an inline literal of letters, digits, `.`, `_` and `-`, whose schema is not a variable, or whose ttl is not a literal duration or whole number of seconds of at least 60 (`'30s'` and `'500ms'` are refused). Two declarations of one prefix must agree on schema and ttl. Keys are stored as `<prefix>:<key>`.

### Validation

`set` checks the value against the schema and throws a `TypeError` if it does not match. `get` checks what it reads: a stored value that no longer matches reads as a miss and is left in place, so changing a type needs no migration. The next `set` overwrites it. The schema's input side is stored, so transforms and defaults apply on `get`.

## Tracing cache calls

On sampled requests, the function runner records one child span per call
through the injected cache service. This works with any backend that implements
`CacheService`. There is no separate provider setup.

| Span        | Attributes                                                               |
| ----------- | ------------------------------------------------------------------------ |
| `cache.get` | `pikku.cache.operation=get` and the boolean `pikku.cache.hit` on success |
| `cache.set` | `pikku.cache.operation=set` and `pikku.cache.ttl` in seconds             |
| `cache.del` | `pikku.cache.operation=del`                                              |

A typed cache also records its declared `pikku.cache.prefix`. Raw keys and
cached values stay private. A miss is a successful read returning `undefined`,
including when the stored value fails validation. A valid `null`, `false`,
`0` or empty string is a hit. A thrown error ends the span with an error
status and no hit flag. Exclude these errors when calculating the hit rate.

## The `cache` service

`createSingletonServices` wraps the backend the host passes as `existingServices.cache` in the typed service:

```typescript
import { TypedCacheService } from '#pikku/caches/pikku-caches.gen.js'

cache: new TypedCacheService(existingServices.cache),
```

The backend is the host's. Building one in `createSingletonServices`, a fallback such as `existingServices?.cache ?? new InMemoryCacheService()` included, is `PKU726` (see [services.md](./services.md#internal-services-come-from-the-platform)). A deployed build has a backend only when a platform services module returns `cache`.

and in `application-types.d.ts`, `cache: TypedCacheService` on `SingletonServices`.

Every backend takes a ttl in whole seconds and refuses one under 60 (`CACHE_MIN_TTL_SECONDS`) rather than rounding it up: Cloudflare KV cannot expire anything sooner, and a cache should behave the same on every backend.

`InMemoryCacheService` keeps entries in one process. It is right for one process and for dev, and wrong across instances. Its `maxEntries` constructor option (default 10,000) sets how many entries it keeps; pass `config.cache?.maxEntries`, as above. `KyselyCacheService` takes the same option and applies it when it sweeps, and `pikku dev` passes `config.cache.maxEntries` to whichever it creates.

`pikku dev` injects the Kysely cache when the project has a database, and an in-memory one otherwise.

For anything shared, the platform services module returns one of:

| Backend                    | Use it when                                     |
| -------------------------- | ----------------------------------------------- |
| `KyselyCacheService`       | The app already has a database: the easy start. |
| `RedisCacheService`        | Hot keys, many writers, several instances.      |
| `CloudflareKVCacheService` | The app runs on Workers.                        |

### Addons

An addon that uses a cache (it declares one with `defineCache`, or a function destructures `cache`) gets its own generated `TypedCacheService` from its own build. It forwards the host's `cache` and wraps it in `createSingletonServices`:

```typescript
export const createSingletonServices = pikkuAddonServices(
  async (_config, { cache }) => ({ cache: new TypedCacheService(cache) })
)
```

The host hands it the backend scoped to the namespace the addon is wired under, so its keys are `<namespace>:<prefix>:<key>` and never meet the host's or another addon's, even under the same prefix. An addon that uses no cache gets no caches file and nothing is scoped.

### Kysely

```typescript
const cache = new KyselyCacheService(kysely)
await cache.init()
```

Rows live in `pikku_cache` with an expiry in epoch milliseconds. An expired row reads as a miss and is deleted when read. `init()` also starts a sweep once a minute (`sweepIntervalMs` constructor option) that deletes every expired row, then the rows closest to expiry beyond `maxEntries` (constructor option, default 10,000). The timer does not keep the process alive and `stop()` ends it (the server stops singleton services on shutdown). `sweep()` runs one sweep on demand. `deleteExpired()` only deletes the expired rows, without trimming to `maxEntries`, and returns how many it deleted. On serverless hosts such as Cloudflare Workers, where a timer is not reliable, pass `sweepIntervalMs: 0`: `init()` then starts no timer, and you call `sweep()` yourself, for example from a scheduled handler.

On MySQL the key is `varchar(255)`, so a key over 255 characters fails at insert. Move to Redis or KV once keys get hot or many writers share them.

### Redis

```typescript
const cache = new RedisCacheService(redis)
```

Eviction is Redis's `maxmemory-policy`, which Pikku does not set. Use `volatile-lru` (or `volatile-ttl`): every cache key has a TTL, so only cache keys are evicted, never the workflow, session or lease keys a shared Redis also holds. `allkeys-lru` is safe only on a Redis dedicated to the cache.

### Cloudflare KV

A unit whose functions destructure `cache` gets `services.cache = new CloudflareKVCacheService(env.KV)` in its worker entry, which `createSingletonServices` wraps as `existingServices.cache`. KV expires entries itself, with these limits:

- The minimum TTL is 60 seconds, the minimum every backend enforces.
- It is eventually consistent: another location can read an old value, or a deleted key, for up to about 60 seconds.
- About one write per second per key; keys up to 512 bytes; values up to 25 MiB.
