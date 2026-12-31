# Pikku Services (Dependency Injection)

## Contents

- [Before You Start](#before-you-start)
- [API Reference](#api-reference)
- [Host platform services](#host-platform-services)
- [Usage Patterns](#usage-patterns)
- [Complete Example](#complete-example)

## Before You Start

```bash
pikku info functions --verbose   # See which services existing functions use
pikku info tags --verbose        # Understand project organization
```

## API Reference

### `pikkuServices(factory)` — singleton services (created once at startup)

```typescript
import { pikkuServices } from '#pikku/setup'
import { JoseJWTService } from '@pikku/jose'

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    // config: your CoreConfig object
    // existingServices: what the runtime built — always a logger, variables
    // and secrets, and schema when a schema package is installed
    const { logger } = existingServices
    const database = new DatabasePool(config.database)
    await database.connect()
    const jwt = new JoseJWTService(
      async () => [{ id: 'my-key', value: config.jwtSecret }],
      logger
    )
    return { config, database, jwt, books: new BookService() }
  }
)
```

### `pikkuWireServices(factory)` — per-request services (fresh per HTTP request, queue job, CLI command, etc.)

```typescript
import { pikkuWireServices } from '#pikku/setup'

export const createWireServices = pikkuWireServices(
  async (singletonServices, wire) => {
    // singletonServices: all singleton services
    // wire: transport context (session, channel, etc.)
    // Pikku merges these with singleton services automatically
    return {
      userSession: createUserSessionService(wire),
      dbTransaction: new DatabaseTransaction(singletonServices.database),
    }
  }
)
```

### `pikkuServerLifecycle(hooks)` — startup and shutdown work

A service factory should **construct** services, not run startup side effects. Seeding a database, warming a cache, starting a background consumer or draining a queue belongs in lifecycle hooks, which receive the singleton services after they are built:

```typescript
// src/lifecycle.ts
import { pikkuServerLifecycle } from '@pikku/core/lifecycle'
import type { SingletonServices } from '../types/application-types.js'

export const lifecycle = pikkuServerLifecycle<SingletonServices>({
  beforeStart: async ({ kysely }) => {
    await runMigrations(kysely) // before the port opens
  },
  afterStart: async (services) => {
    await seedDevData(services) // server is accepting traffic
  },
  beforeStop: async ({ queueService }) => {
    await queueService.drain() // services are still alive here
  },
  afterStop: async () => {
    await releaseExternalLock() // services are ALREADY stopped
  },
})
```

Every hook is optional. Order is `beforeStart` → server starts → `afterStart`, then on SIGINT or SIGTERM `beforeStop` → services stopped → server stopped → `afterStop`. A repeat signal while this runs is ignored, so the sequence always finishes.

**`afterStop` runs after the singleton services have been stopped.** It still receives the services object, but the services inside it are shut down — using one there is a use-after-close bug. Anything that needs a live service goes in `beforeStop`.

Export **exactly one** `pikkuServerLifecycle` from anywhere in the project source; the inspector finds it by the wrapper call, so the filename is free (`src/lifecycle.ts` by convention). It must be an exported `const` initialized with a direct call to `pikkuServerLifecycle` — a re-export or a conditional wrapper is invisible to the inspector.

The CLI runs these hooks in `pikku dev` and `pikku serve`. The standalone provider also generates calls to them in the binary. Check the provider before relying on a process lifetime in a serverless environment.

### Auto-Generated Service Manifest

After `pikku all`, Pikku generates `.pikku/pikku-services.gen.ts`, a manifest of which services are actually used by wired functions:

```typescript
export const requiredSingletonServices = {
  database: true, // used by getUser, deleteUser
  audit: true, // used by deleteUser
  cache: false, // not used by any wired function
  jwt: true, // used by auth middleware
} as const

export type RequiredSingletonServices = Pick<
  SingletonServices,
  'database' | 'audit' | 'jwt'
> &
  Partial<Omit<SingletonServices, 'database' | 'audit' | 'jwt'>>
```

## Host platform services

There are three layers: platform services, singletons and wire services. The
first belongs to whoever runs the app. A hosting platform or local tool names one
module that exports `createPlatformServices`, typed with `pikkuPlatformServices`
from `#pikku/setup`.

```typescript
import { pikkuPlatformServices } from '#pikku/setup'

export const createPlatformServices = pikkuPlatformServices(
  async (env, services, { requiredServices }) => ({
    queueService: new HostQueueService(env),
  })
)
```

- A deploy provider names it with `platformServicesModule(ctx)`. A standalone
  build takes it from the host: `pikku deploy plan`, `pikku deploy apply` and
  `pikku ci -p` accept `--platformServices <module>`, repeatable (modules run in
  the order given; a later one's key wins, with a warning). `pikku dev` and
  `pikku serve` take `--platform-services <module>` the same way. There is no
  config key: the host chooses, not the project.
- The modules are chosen when the build is made: `deploy apply --fromPlan` does
  not build, so it ignores `--platformServices` with a warning. Pass them to the
  `deploy plan` that makes the plan.
- Only backends whose provider takes the modules (`standalone`) get them; the
  others are built without them, with a warning. With none, the run is refused.
  Use `--backend <name>` to pick one.
- The build refuses a module named twice, one with neither export, one that
  would bundle a second `@pikku/core`, and a package it cannot find. A compiled
  `pikku` binary cannot fall back to its own install: add the package to the
  project.
- The module may also export `createMessageCatcher(env)`: under `pikku dev` the
  function it returns takes each message the app sends through `messaging` in
  place of the provider. Builds, `pikku serve` and `--test` ignore it.
- The module may also export a `serverLifecycle` (`pikkuServerLifecycle`).
  Built entries, `pikku dev` and `pikku serve` run it around the app's: it starts
  before the app's hooks and stops after them. Start queue workers in its
  `afterStart` (after the app's `beforeStart`), never in
  `createPlatformServices`, which runs before the singletons exist; drain in its
  `beforeStop`. The NATS module's drain waits at most 10 seconds; a job still
  running then is acknowledged if it finishes before the connection closes, and
  otherwise may be redelivered after its `ack_wait` and run again, so keep jobs
  idempotent.
- For NATS, do not add NATS code to the app: the host names
  `@pikku/queue-nats/platform-services`. It connects only when `NATS_URL` is
  set, so the same build runs in memory anywhere else.
- It is the only layer that reads the raw `env`. Addons have singleton and wire
  services only, and never receive it.
- What it returns arrives in `createSingletonServices` as `existingServices`. An
  app that returns its own service for one of those keys wins, with a warning.
- A service that varies by where the app runs belongs here. Everything else
  stays in `createSingletonServices`.

Reference: `docs/services.md`.

## Usage Patterns

### Using Services in Functions

**Every service must be declared in `SingletonServices` (or `Services`) in `application-types.d.ts`.** Never access a service via a body-level cast (`services as typeof services & { myService: MyService }`) — that means the type is missing. Add the import and the field to `SingletonServices`, then destructure inline in the function signature. The inspector emits `SERVICES_NOT_DESTRUCTURED` (`PKU410`) and tree-shaking breaks when the first param is a plain identifier rather than an object pattern. Never `new` a service inside a function — services arrive only via injection.

```typescript
// ✅ Correct — inline destructure, no cast
const getUser = pikkuFunc({
  title: 'Get User',
  func: async ({ db, logger, jwt }, { userId }) => {
    logger.info('Fetching user', { userId })
    return { user: await db.getUser(userId) }
  },
})

// ❌ Wrong — named param + body cast; inspector warns + tree-shaking breaks
const getUser = pikkuFunc({
  func: async (services, { userId }) => {
    const { db } = services as typeof services & { db: DbService }
    // ...
  },
})
```

### Services Are Never Optional Inside a Function

**Never write a `if (!service) throw ...` existence guard in a function body.** It is dead code, and it defeats the platform.

Optionality lives in exactly one place — `services.ts` / the `SingletonServices` declaration — and it means _"this may not be created"_, not _"this may be missing at call time"_. The generated manifest records direct consumers. The factory must also construct dependencies of required services and services used only by lifecycle hooks. For example, guard a database needed by an API client with `requiredSingletonServices.database || requiredSingletonServices.api`.

The types enforce this rather than merely documenting it. The inspector records the services destructured by every wired `func`, `permissions` **and** `middleware`, and emits them as `RequiredSingletonServices`. The generated function types then default their service parameter to:

```typescript
export type WiredSingletonServices = RequiredSingletonServices &
  SingletonServices
export type WiredServices = SecretlessServices<
  RequiredSingletonServices & Services
>
```

The `SecretlessServices<...>` wrapper is why `secrets` never appears in a
function's services: it is stripped at the type level, not merely omitted by
convention. Read secrets in a service factory or middleware and hand the value
to a service instead.

so a service that is `foo?: Foo` in `SingletonServices` arrives as a non-optional `Foo` in every function, permission and middleware that uses it. There is nothing to guard against.

```typescript
// ✅ Correct — destructure and use; creation is guaranteed by the manifest
const listThreads = pikkuFunc({
  func: async ({ agentRunService }, { threadId }) => {
    return await agentRunService.getThreadMessages(threadId)
  },
})

// ❌ Wrong — unreachable guard; signals a misunderstanding of service wiring
const listThreads = pikkuFunc({
  func: async ({ agentRunService }, { threadId }) => {
    if (!agentRunService) throw new MissingServiceError('agentRunService')
    return await agentRunService.getThreadMessages(threadId)
  },
})
```

If a service really is conditional at runtime (e.g. an optional integration a deployment may not configure), that is a **configuration** concern: branch on config, or fail fast at startup in `services.ts` — not per-request in every function.

### Dynamic Import Optimization

Use the generated manifest to conditionally import heavy dependencies — only the services actually wired get instantiated:

```typescript
import { requiredSingletonServices } from '#pikku/pikku-services.gen.js'

const createSingletonServices = pikkuServices(async (config, { logger }) => {
  let jwt: JWTService | undefined
  if (requiredSingletonServices.jwt) {
    const { JoseJWTService } = await import('@pikku/jose')
    jwt = new JoseJWTService(keys, logger)
  }

  let database: Database | undefined
  if (requiredSingletonServices.database) {
    database = await createDatabase(config.databaseUrl)
  }

  return { config, jwt, database }
})
```

A deployment split regenerates this manifest **per unit**, so the same
`services.ts` sees a different manifest in each bundle and each unit builds only
what its own functions, middleware and permissions reach. A `services.ts` that
constructs unconditionally gets none of that: every unit pays for every service,
and the split buys nothing but duplicated bytes. Branching on the manifest is
what makes the split real.

### Audit Wire Service

`createInvocationAudit` + `createAuditedKysely` add per-request audit buffering that flushes on request close (no-op if `audit` is unconfigured). For the full pattern, no-op behavior, custom-event usage, and hosting notes, read `references/audit-wire-service.md`.

### Built-in Services

| Service                 | Package                | Purpose                                 |
| ----------------------- | ---------------------- | --------------------------------------- |
| `ConsoleLogger`         | `@pikku/core/services` | Console-based logging                   |
| `JoseJWTService`        | `@pikku/jose`          | JWT sign/verify via jose                |
| `LocalSecretService`    | `@pikku/core/services` | Local development secrets               |
| `LocalVariablesService` | `@pikku/core/services` | Local environment variables             |
| `PinoLogger`            | `@pikku/pino`          | Structured logging via Pino             |
| `createInvocationAudit` | `@pikku/core/services` | Per-request audit buffer                |
| `createAuditedKysely`   | `@pikku/kysely`        | Auto-capture DB queries as audit events |

## Complete Example

```typescript
// services.ts
import { pikkuServices, pikkuWireServices } from '#pikku/setup'
import { JoseJWTService } from '@pikku/jose'

// Custom service
class TodoStore {
  private todos: Map<string, Todo> = new Map()
  async create(title: string, priority: string) {
    const todo = { id: crypto.randomUUID(), title, priority, completed: false }
    this.todos.set(todo.id, todo)
    return todo
  }
  async get(id: string) {
    return this.todos.get(id)
  }
  async list() {
    return [...this.todos.values()]
  }
  async delete(id: string) {
    this.todos.delete(id)
  }
}

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const jwt = new JoseJWTService(
      async () => [{ id: 'my-key', value: config.jwtSecret }],
      existingServices.logger
    )
    return {
      config,
      jwt,
      todoStore: new TodoStore(),
    }
  }
)

export const createWireServices = pikkuWireServices(
  async (singletonServices, wire) => ({
    scopedLogger: new ScopedLogger(wire.session?.userId),
  })
)

// functions/todos.functions.ts — services are auto-injected
export const createTodo = pikkuFunc({
  title: 'Create Todo',
  func: async ({ todoStore, logger }, { title, priority }) => {
    const todo = await todoStore.create(title, priority)
    logger.info('Created todo', { id: todo.id })
    return { todo }
  },
})
```
