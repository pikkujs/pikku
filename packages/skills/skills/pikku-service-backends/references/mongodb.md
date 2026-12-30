# MongoDB (`@pikku/addon-mongodb`)

## Contents

- [`PikkuMongoDB` — connection wrapper](#pikkumongodb-connection-wrapper)
- [Available services](#available-services)
- [`MongoDBSecretService`](#mongodbsecretservice)
- [Full setup](#full-setup)

```bash
bun add @pikku/addon-mongodb
```

Without code: `--platform-services @pikku/addon-mongodb/platform-services` with
`MONGODB_URL` and `MONGODB_DATABASE`. It sets `agentStorage`, `agentRunState`,
`agentRunService` and `sessionStore`, and `workflowService` with
`workflowRunService` when an earlier module returned a `leaseService`. The other
services below you build yourself.

## `PikkuMongoDB` — connection wrapper

Every service below takes a `Db`, so the wrapper is constructed and initialised
first.

```typescript
import { PikkuMongoDB } from '@pikku/addon-mongodb/services'

const mongo = new PikkuMongoDB(
  logger: Logger,
  clientOrUri: MongoClient | string,
  dbName: string,
  options?: MongoClientOptions
)

await mongo.init()
mongo.db  // Db instance for queries
await mongo.close()
```

## Available services

| Service                      | Interface                                     | Purpose                                        |
| ---------------------------- | --------------------------------------------- | ---------------------------------------------- |
| `MongoDBChannelStore`        | `ChannelStore`                                | WebSocket channel state persistence            |
| `MongoDBEventHubStore`       | `EventHubStore`                               | Event hub state persistence                    |
| `MongoDBWorkflowService`     | `PikkuWorkflowService`                        | Workflow definition storage                    |
| `MongoDBWorkflowRunService`  | `WorkflowRunService`                          | Workflow execution tracking                    |
| `MongoDBDeploymentService`   | `DeploymentService`                           | Deployment state management                    |
| `MongoDBAgentStorageService` | `AgentStorageService`, `AgentRunStateService` | AI conversation/run storage                    |
| `MongoDBAgentRunService`     | `AgentRunService`                             | Agent execution tracking                       |
| `MongoDBSecretService`       | `SecretService`                               | Encrypted secret storage (envelope encryption) |
| `MongoDBSessionStore`        | `SessionStore`                                | Persisted user sessions                        |

All of them take a `Db` in the constructor and have an `init()` method that
creates the collections and indexes. **Await it** — a service used without it
behaves like an unindexed collection.

## `MongoDBSecretService`

Envelope encryption: `key` derives the KEK that wraps each secret's own DEK.
Keeping `previousKey` set is what makes `rotateKEK()` possible — it re-wraps
every secret onto the current key and returns the new version.

```typescript
import { MongoDBSecretService } from '@pikku/addon-mongodb/services'

const secrets = new MongoDBSecretService(mongo.db, {
  key: 'your-key-encryption-passphrase',
  keyVersion: 2, // defaults to 1
  previousKey: 'the-passphrase-you-are-rotating-away-from',
  audit: true, // log write/delete/rotate through the audit sink
  auditReads: false, // reads too — noisy, off by default
})
await secrets.init()

await secrets.setSecret('api-key', { key: 'sk-...' })
const value = await secrets.getSecret<{ key: string }>('api-key')
await secrets.rotateKEK()
```

## Full setup

```typescript
import {
  PikkuMongoDB,
  MongoDBChannelStore,
  MongoDBWorkflowService,
} from '@pikku/addon-mongodb/services'
import { RedisLeaseService } from '@pikku/redis'
import { pikkuPlatformServices } from '#pikku/setup'

// platform-services.ts, named by the host: the core services
export const createPlatformServices = pikkuPlatformServices(
  async (env, services) => {
    const mongo = new PikkuMongoDB(
      services.logger ?? new ConsoleLogger(),
      env.MONGO_URI!,
      'myapp'
    )
    await mongo.init()
    const leaseService = new RedisLeaseService(env.REDIS_URL!)
    const workflowService = new MongoDBWorkflowService(mongo.db, {
      leaseService,
    })
    await workflowService.init()
    return { leaseService, workflowService }
  }
)

// services.ts: the app's own stores
export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const mongo = new PikkuMongoDB(
      existingServices.logger,
      config.mongoUri,
      'myapp'
    )
    await mongo.init()
    const channelStore = new MongoDBChannelStore(mongo.db)
    await channelStore.init()
    return { config, database: mongo, channelStore }
  }
)
```

`leaseService` and `workflowService` are `CoreSingletonServices` keys, so
building them in `pikkuServices` is PKU726. The platform module and the app
each open their own connection.

`MongoDBWorkflowService` requires a `leaseService` to lock runs and steps, and
`@pikku/addon-mongodb` ships none — pair it with Redis, a Kysely lease service, or
`InMemoryLeaseService` for a single process.
