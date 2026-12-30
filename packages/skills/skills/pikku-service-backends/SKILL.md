---
name: pikku-service-backends
description: >-
  Pick or wire backends for Pikku services: S3 files, SQS, AWS/Redis/MongoDB secrets and stores, AJV/cfworker schemas, sessions. Service factories are pikku-services; SQL is pikku-kysely.
installGroups: [core]
---

# Pikku Service Backends

Constructor shapes and method signatures come from `pikku doc` — run
`pikku doc --ai` for the installed surface. This skill is the part the compiler
cannot tell you: which backend implements which interface, and what changes when
you swap one for another.

`pikku-services` covers how to build and wire a service. This covers what to put
behind the interface. For uploading and reading files through `content`, use
`pikku-content`.

## Where a backend is constructed

A service under a `CoreSingletonServices` key (`content`, `queueService`,
`cache`, `graph`, `timeSeries`, `workflowService`, `leaseService`, `sessionStore`, `kysely`,
`messaging`, …) is an interface Pikku calls, and its backend comes from the
**platform layer**: a module exporting `createPlatformServices`, built with
`pikkuPlatformServices` from `#pikku/setup`, that the host passes
(`--platform-services <module>` to `pikku dev`, `pikku serve`, `pikku deploy
plan` or `pikku ci`, or a deploy provider's `platformServicesModule`).

```typescript
// platform-services.ts, named by the host
import { pikkuPlatformServices } from '#pikku/setup'
import { ConsoleLogger } from '@pikku/core/services'
import { S3Content } from '@pikku/addon-aws-s3/content'

export const createPlatformServices = pikkuPlatformServices(
  async (env, services) => ({
    content: new S3Content(
      { bucketName: env.S3_BUCKET!, region: env.AWS_REGION! },
      services.logger ?? new ConsoleLogger()
    ),
  })
)
```

Many backends come from a product's addon, and an addon can export the module
ready-made. Then there is no file to write:
`--platform-services @pikku/addon-aws-s3/platform-services` with `S3_BUCKET` set,
or `@pikku/addon-valkey/platform-services` with `VALKEY_URL`.

The app's `pikkuServices` receives it as `existingServices.content` and needs
no line for it: whatever the host passed is in the services unless the app
replaces it. The app may also wrap the host's own service for a key
(`cache: new TypedCacheService(existingServices.cache)`).

`pikku all` reports `PKU726` (an error) for a core key the app's `pikkuServices`
builds, and a fallback counts: `existingServices?.content ?? new S3Content(...)`
is still the app choosing a backend. Addon factories are not checked.

`logger`, `variables`, `secrets` and `schema` are core keys like the rest:
every runtime passes them, building a console logger, `process.env` variables,
secrets over those variables and the installed schema package's service when
the host did not. So a secret backend (`AWSSecrets`, `RedisSecretService`,
`MongoDBSecretService`), a logger (`PinoLogger`) and a schema service the
project wants instead of the default go in the platform services module.
`config` is the factory's first parameter. Only `jwt` is still built in
`pikkuServices`: its signing keys are the app's. Stores with no core key
(`channelStore`, a `PikkuMongoDB` handle) are the app's own and stay there too.

There is no config key for choosing a backend: the host picks the module. A
deployed build gets the host's content, queue or cache backend, or none.

## Pick a backend

| Interface                                              | Backends                                                                         | Package                                                         |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `ContentService`                                       | `S3Content`                                                                      | `@pikku/addon-aws-s3`                                           |
| `QueueService`                                         | `SQSQueueService`                                                                | `@pikku/lambda`                                                 |
| `SecretService`                                        | `AWSSecrets`, `RedisSecretService`, `MongoDBSecretService`                       | `@pikku/lambda/secrets`, `@pikku/redis`, `@pikku/addon-mongodb` |
| `SchemaService`                                        | `AjvSchemaService`, `CFWorkerSchemaService`                                      | `@pikku/schema-ajv`, `@pikku/schema-cfworker`                   |
| `ClusterRelay`                                         | `PgClusterRelay`, `RedisClusterRelay`, `NatsClusterRelay`                        | `@pikku/kysely-postgres`, `@pikku/redis`, `@pikku/queue-nats`   |
| `ChannelStore`, `EventHubStore`                        | Redis, MongoDB                                                                   | `@pikku/redis`, `@pikku/addon-mongodb`                          |
| `PikkuWorkflowService`, `WorkflowRunService`           | Redis, MongoDB                                                                   | `@pikku/redis`, `@pikku/addon-mongodb`                          |
| `SessionStore`, `AgentRunService`, `DeploymentService` | Redis, MongoDB                                                                   | `@pikku/redis`, `@pikku/addon-mongodb`                          |
| `AgentStorageService`, `AgentRunStateService`          | MongoDB **only**                                                                 | `@pikku/addon-mongodb`                                          |
| `AtomicStoreService`                                   | `createValkeyAtomicStore` with the generated atomic functions                    | `@pikku/redis`                                                  |
| `AIGatewayCacheService`                                | `RedisAIGatewayCacheService.create` with the generated atomic functions          | `@pikku/redis`                                                  |
| `AIGatewayService`                                     | `KyselyAIGatewayService` with a host-owned database and stable gateway namespace | `@pikku/kysely`                                                 |
| `AIGatewayUsageService`                                | `KyselyAIGatewayUsageService` with a host-owned database                         | `@pikku/kysely`                                                 |
| `LeaseService`                                         | `RedisLeaseService`                                                              | `@pikku/redis`                                                  |

Keep gateway policy and `pikkuAtomicFunc` declarations in the application or addon.
The host can supply `aiGatewayService` for persistent model assignments and
`aiGatewayUsageService` for receipts independently. Seed aliases on startup.
An edit uses the revision the operator read. If the update returns `undefined`,
reload the assignment before offering another edit.
Keep driver imports, connection creation and schema setup out of domain addons.
For dedicated connections, import `redisAIGatewayPlatformServices` from
`@pikku/redis` and `postgresAIGatewayPlatformServices` from
`@pikku/kysely-postgres` in the host platform factory. Pass the host services
and required-services context through and return all contributed singletons
for shutdown. Use `RedisAIGatewayCacheService.create` for a borrowed transport.
Pass a stable cache prefix. Share it across replicas of one gateway. Give independent gateways distinct prefixes on a shared database so each can only acknowledge its own receipts. Acknowledge receipts only after a successful
write. Replaying a receipt must preserve its payload.

SQL also supports several of these store interfaces.
`KyselyChannelStore`, `KyselyWorkflowService`, `KyselySecretService` and friends
live in `@pikku/kysely` and are covered by `pikku-kysely`, because using them
means writing queries.

Per-package detail: `references/aws.md`, `references/redis.md`, `references/mongodb.md`, `references/schema.md`.

## What changes when you swap a backend

### Redis and MongoDB are not interchangeable, in two ways

They cover almost the same interface list, but:

- **MongoDB has AI conversation storage and Redis does not.**
  `MongoDBAgentStorageService` is the only implementation of
  `AgentStorageService`/`AgentRunStateService`. A Redis-only deployment cannot
  persist agent conversations.
- **Every MongoDB service needs `await init()`; no Redis service does.** `init()`
  is what creates the collections and indexes. Constructing a
  `MongoDBChannelStore` and using it without awaiting `init()` compiles and then
  behaves like an unindexed collection — slow first, wrong later.

Redis services take the connection directly (an ioredis `Redis`, `RedisOptions`,
or a URL string). MongoDB services take a `Db`, which means a `PikkuMongoDB`
wrapper has to be constructed and initialised before any of them.

### `S3Content` covers every S3-compatible store

Set `endpoint` for Backblaze B2, Cloudflare R2, SeaweedFS or MinIO. It:

- treats `bucket` on every call as a **logical** bucket stored as a path prefix
  (`${bucket}/${key}`) inside the one real bucket the config names. Do not
  provision a bucket per logical bucket.
- **swallows write failures**: `writeFile`, `copyFile` and `deleteFile` log and
  return `false` rather than throwing, while the read and signing paths throw.
  An ignored return value is a silently lost file.
- stores public files with a `public-read` ACL. B2 and R2 have no per-file ACL,
  so there set `publicBucketName` to a second bucket anyone can read.

### Secret backends differ on whether the app can write

- **`AWSSecrets` is read-only.** `setSecret` and `deleteSecret` throw. Secrets
  are managed out of band; the app only reads them.
- **Redis and MongoDB do envelope encryption** and can write, delete, and
  `rotateKEK()`. Rotation requires `previousKey` to have been set — a service
  constructed without it cannot rotate later without a redeploy.
- **Only MongoDB has audit hooks** (`audit`, `auditReads`).

`AWSSecrets` also collapses every failure — missing, denied, binary-only — into
the same `FATAL: Error finding secret: <id>`, with the real reason on the error's
`cause`. Read `cause` before concluding a secret is absent; `hasSecret` returns
`false` for any error and cannot distinguish the two either.

### AJV and cfworker are not drop-in equivalents

Swapping them changes behaviour without changing types:

- **`useDefaults`**: AJV fills schema defaults into the validated object in
  place. cfworker does not, so a field you relied on being defaulted arrives
  `undefined` on Workers.
- **Recompilation**: AJV caches by name for the process lifetime — a second
  `compileSchema` with the same name is a no-op. cfworker replaces the validator
  when the schema value changes, which is what lets a dev hot-reload pick up
  regenerated schemas. On AJV, restart the process instead.
- **Coercion is neither one's job.** `coerceTypes` is off; a query-string `"1"`
  becomes `1` in the wiring layer, not here.

Both throw `UnprocessableContentError` (422) on a failed validation, and both
throw a **bare string** — `Missing validator for <name>` — for a _missing_
schema. It is not an `Error`, so `catch (e) { e.message }` reads `undefined`.
That almost always means codegen did not run.

Use cfworker on Cloudflare Workers: AJV compiles with `new Function`, which the
Workers runtime forbids.

### SQS gives you no result back

`SQSQueueService` sets `supportsResults = false` and `getJob()` always throws —
the transport is fire-and-forget. So is the Azure Storage Queue backend. Reach
for BullMQ or PgBoss (see `pikku-wiring`) when a caller needs the job's result.

## What NOT to do

- Do not ignore the boolean from `writeFile`, `copyFile` or `deleteFile`.
  `S3Content` reports failure that way and does not throw.
- Do not construct a MongoDB-backed service without awaiting `init()`.
- Do not assume AJV and cfworker validate identically — `useDefaults` alone
  changes what your function receives.
- Do not provision one real bucket per logical bucket; the prefix is the bucket.
- Do not reach for SQS when a caller needs the result of the job.
