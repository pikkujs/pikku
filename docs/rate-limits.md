# Rate limits

A rate limit caps how many **external** calls a caller can make in a window. It applies to HTTP routes and to MCP tools, resources and prompts. An internal call (`rpc`, a queue job, a workflow step) is never counted, so a function that fans out to others costs its caller one hit. The routes Pikku generates for unit-to-unit calls (`/mesh/rpc/:rpcName`, `/__pikku/queue-job`, `/__pikku/scheduler-job`) are exempt.

## Setting a limit

```typescript
import { addGlobalRateLimiter } from '@pikku/core/middleware'

addGlobalRateLimiter({
  limit: 100,
  windowMs: 60_000,
  ipHeader: 'cf-connecting-ip',
})
```

Every HTTP route and MCP tool, resource and prompt is counted per caller and per route (or tool). A function can replace the limit, or opt out:

```typescript
export const submitContact = pikkuSessionlessFunc({
  rateLimit: { limit: 3, windowMs: 60 * 60_000 },
  func: async (services, data) => {
    /* ... */
  },
})

export const health = pikkuSessionlessFunc({
  rateLimit: false,
  func: async () => ({ ok: true }),
})
```

A function's own `rateLimit` **replaces** the global limit; it does not add to it. A route can carry its own too, `wireHTTP({ route, func, rateLimit: false })`, which wins over the function's.

`POST /rpc/:rpcName` dispatches to the function `rpcName` names, so that function's own `rateLimit` is the one that applies, counted per function. This holds for a function an addon provides, too.

## Who the caller is

`ipHeader` names the request header your proxy sets with the client address, such as `cf-connecting-ip` or `x-forwarded-for`.

There is no default, because a header the client can set is not an address to trust. Without `ipHeader` every caller shares one bucket per route or tool, and a warning says so. An MCP call with no HTTP request behind it has no address, so its callers share one bucket per tool.

A comma-separated list such as `x-forwarded-for` is read **from the right**. A proxy appends the address it saw to the end of the list, so everything to its left is whatever the client claimed, and reading from the left would let a caller pick a new bucket on every request. `trustedProxies` (default 1) is how many entries your own proxies appended: with a CDN in front of a load balancer, set it to 2.

## Where the counts live

Add a `rateLimitService` to the singleton services:

| Service                                               | Counts are                                                              |
| ----------------------------------------------------- | ----------------------------------------------------------------------- |
| `InMemoryRateLimitService` (`@pikku/core/services`)   | per process, and gone on restart                                        |
| `KyselyRateLimitService` (`@pikku/kysely`)            | in the `pikku_rate_limit` table, shared and durable                     |
| `PgKyselyRateLimitService` (`@pikku/kysely-postgres`) | as Kysely's, with windows judged on the database clock                  |
| `RedisRateLimitService` (`@pikku/redis`)              | in Valkey, or Redis 7 and later: shared, with the key TTL as the window |

A limit with no `rateLimitService` answers every call with a 501, so a missing service is never mistaken for a limit that works. Use a shared store whenever more than one instance serves traffic.

On Cloudflare Workers, use `KyselyRateLimitService` over D1. Workers KV is eventually consistent, so a counter kept in it loses hits under concurrency.

## What a refused call looks like

- HTTP answers `429` with a `Retry-After` header in whole seconds, and `retryAfterMs` in the body. MCP answers with error code `-32000`.
- The check runs before authentication and validation, so a call that would have failed is refused exactly as one that would have succeeded.
- A refused call is not counted, so a caller that keeps going cannot hold a full window open.
- If the store cannot be reached the call is refused with `503`. Set `onStoreError: 'allow'` to let calls through instead, which turns the limit off while the store is down.

## How many calls were refused

A store can total what it refused, per route or tool and per hour:

```typescript
const refused = await rateLimitService.refusals?.({
  since: Date.now() - 24 * 60 * 60_000,
})
// [{ scope: 'http:post:/contact', hour: 1798711200000, count: 41 }]
```

A total is written only when a call is refused, and never says who was calling. Totals are kept for 31 days. A Valkey set to evict keys when memory runs out may drop them sooner. `InMemoryRateLimitService` and `RedisRateLimitService` keep totals. The Kysely services do not yet, and have no `refusals`.

The admin addon returns them as `admin:getRateLimitRefusals({ since })`, for a caller with `admin:rateLimits:read`. Its `kept` is false when the app's store keeps no totals, so an empty list is not mistaken for no refusals. Its `since` is when counting began, if that is later than the time asked for: `InMemoryRateLimitService` starts again with each process (`refusalsSince`).

`RedisRateLimitService` runs one [atomic function](atomic-functions.md) per call, which decides and totals together. It takes an ioredis `Redis` or `Cluster`. On a cluster, all the keys of one `keyPrefix` live in one hash slot. Every key starts with `<keyPrefix>:`, so its login can be limited to those. The login needs `FUNCTION LIST`, `FUNCTION LOAD` and `FCALL`, besides the commands the function runs: `TYPE`, `HGET`, `HSET`, `PTTL` and `PEXPIRE`, and `HGETALL` for `refusals`.

## Writing a store

A store implements one method. It has to count and compare in a single atomic step, so concurrent hits never admit more than the limit:

```typescript
interface RateLimitService {
  hit(
    key: string,
    limit: number,
    windowMs: number,
    scope?: string
  ): Promise<RateLimitResult>
  refusals?(q: { since: number }): Promise<RateLimitRefusals[]>
}
```

The window opens at a key's first hit after the previous window ended. `defineServiceTests` from `@pikku/test` runs the shared conformance suite against it.
