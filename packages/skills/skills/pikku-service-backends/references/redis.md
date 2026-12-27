# Redis (`@pikku/redis`)

## Contents

- [`RedisSecretService`](#redissecretservice)
- [`RedisLeaseService`](#redisleaseservice)
- [Full setup](#full-setup)

```bash
yarn add @pikku/redis
```

Redis-backed implementations of Pikku's core service interfaces, using
[ioredis](https://github.com/redis/ioredis). Every service accepts a Redis
connection — an ioredis `Redis` instance, `RedisOptions`, or a connection
string — in its constructor. None of them need an `init()` call.

| Service                   | Interface              | Purpose                                               |
| ------------------------- | ---------------------- | ----------------------------------------------------- |
| `RedisClusterRelay`       | `ClusterRelay`         | Cross-node room and subscription updates over Pub/Sub |
| `RedisChannelStore`       | `ChannelStore`         | WebSocket channel state persistence                   |
| `RedisEventHubStore`      | `EventHubStore`        | Event hub state persistence                           |
| `RedisWorkflowService`    | `PikkuWorkflowService` | Workflow definition storage                           |
| `RedisWorkflowRunService` | `WorkflowRunService`   | Workflow execution tracking                           |
| `RedisDeploymentService`  | `DeploymentService`    | Deployment state management                           |
| `RedisAgentRunService`    | `AgentRunService`      | Agent execution tracking                              |
| `RedisSecretService`      | `SecretService`        | Encrypted secret storage (envelope encryption)        |
| `RedisSessionStore`       | `SessionStore`         | Persisted user sessions                               |
| `RedisLeaseService`       | `LeaseService`         | Named leases with fencing tokens                      |
| `RedisCacheService`       | `CacheService`         | Cache entries, each with a TTL in seconds             |

There is no Redis implementation of `AgentStorageService` — AI conversation
storage is MongoDB-only.

## `RedisSecretService`

Envelope encryption: `key` derives the KEK that wraps each secret's own DEK.
Keeping `previousKey` set is what makes `rotateKEK()` possible — it re-wraps
every secret onto the current key and returns the new version.

```typescript
import { RedisSecretService } from '@pikku/redis'

const secrets = new RedisSecretService(
  connectionOrConfig: Redis | RedisOptions | string,
  config: {
    key: string          // the KEK passphrase
    keyVersion?: number  // defaults to 1
    previousKey?: string // required to rotate
    keyPrefix?: string   // namespaces the redis keys
  }
)

await secrets.getSecret<T = string>(key: string): Promise<T>
await secrets.getSecrets<T>(keys: (keyof T & string)[]): Promise<Partial<T>>
await secrets.hasSecret(key: string): Promise<boolean>
await secrets.setSecret(key: string, value: unknown): Promise<void>
await secrets.deleteSecret(key: string): Promise<void>
await secrets.rotateKEK(): Promise<number>
await secrets.close(): Promise<void>
```

## `RedisLeaseService`

Each lease is a hash Redis expires itself, and every check-and-set is one Lua
script that reads the time with `TIME`, so a lease is judged — and its
`expiresAt` reported — on Redis's clock, never the worker's. A fast worker
clock can neither take a live lease nor stretch its own.

The token comes from a counter stored beside the lease that release never
deletes, so the next holder always gets a higher token. That counter is one
small key per lease name, kept forever. On a replicated Redis with async
failover a promoted replica can miss the latest `INCR`, so a token is only as
durable as the write it rode on.

```typescript
import { RedisLeaseService } from '@pikku/redis'
import { holdLease } from '@pikku/core/services'

const leaseService = new RedisLeaseService(config.redisUrl, {
  keyPrefix: 'pikku', // lease keys are `<prefix>:lease:{<key>}`
})

await holdLease(leaseService, 'nightly-report', async (lease, signal) => {
  // ...
})
```

## Full setup

```typescript
import {
  RedisChannelStore,
  RedisLeaseService,
  RedisWorkflowService,
  RedisSecretService,
} from '@pikku/redis'
import { pikkuPlatformServices } from '#pikku/setup'

// platform-services.ts, named by the host: the core services
export const createPlatformServices = pikkuPlatformServices(async (env) => {
  const leaseService = new RedisLeaseService(env.REDIS_URL!)
  const workflowService = new RedisWorkflowService(env.REDIS_URL!, {
    leaseService,
  })
  return {
    logger: new PinoLogger(),
    secrets: new RedisSecretService(env.REDIS_URL!, {
      key: env.KEK_PASSPHRASE!,
    }),
    leaseService,
    workflowService,
  }
})

// services.ts: the app's own stores
export const createSingletonServices = pikkuServices(
  async (config, existingServices) => ({
    config,
    channelStore: new RedisChannelStore(config.redisUrl),
  })
)
```

`logger`, `secrets`, `leaseService` and `workflowService` are
`CoreSingletonServices` keys, so building them in `pikkuServices` is PKU726.
`channelStore` has no core key.

## `RedisCacheService`

One key per entry (`<keyPrefix>:cache:<key>`) with `EX` set to the TTL in seconds (at least 60). Eviction is Redis's `maxmemory-policy`, which Pikku does not set: use `volatile-lru` (or `volatile-ttl`), so only keys with a TTL, the cache's, are evicted and never workflow, session or lease keys. `allkeys-lru` is safe only on a Redis dedicated to the cache.
