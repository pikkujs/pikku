# Services

Services are what your functions destructure: a database client, a queue, a mail
client. They are built in ordinary code, in three layers.

| Layer     | Factory                  | Written by | Built                   | Reads the raw environment |
| --------- | ------------------------ | ---------- | ----------------------- | :-----------------------: |
| Platform  | `createPlatformServices` | the host   | once, before the app    |            yes            |
| Singleton | `pikkuServices`          | the app    | once, at startup        |            no             |
| Wire      | `pikkuWireServices`      | the app    | for each request or job |            no             |

An addon has its own singleton and wire factories (`pikkuAddonServices` and
`pikkuAddonWireServices`). It has no platform layer, and its factories never
receive the host's environment.

## Singleton and wire services

```ts
export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const variables = existingServices?.variables ?? new LocalVariablesService()
    const secrets =
      existingServices?.secrets ?? new LocalSecretService(variables)
    const queueService =
      existingServices?.queueService ?? (await makeQueue(secrets))
    return { config, variables, secrets, queueService }
  }
)

export const createWireServices = pikkuWireServices(
  async ({ logger }, wire) => ({
    audit: new AuditService(logger, wire),
  })
)
```

`existingServices` holds what the runtime built before your app, including
whatever the platform layer returned. Order and dependencies are the order of
your code.

Teardown is the service's own `stop()` on the value you return.
`stopSingletonServices` calls it in reverse of the order services were built,
addon packages first. Work to do once the server is up belongs in
`pikkuServerLifecycle`.

A service whose settings are missing at startup should throw. Do not fall back to
a stub.

## Host platform services

A host (a hosting platform, a local tool) can supply platform services from one
ordinary module:

```ts
import { pikkuPlatformServices } from '@pikku/core/lifecycle'

export const createPlatformServices = pikkuPlatformServices(
  async (
    env,
    services, // what the entry holds so far
    { requiredServices } // the services this unit, or pikku dev, reaches
  ) => ({
    queueService: new HostQueueService(env),
  })
)
```

The types default to Pikku's own services and a string `env`. Pass your own as
`pikkuPlatformServices<MyServices, MyEnv>`, for example to read Cloudflare
bindings.

- It runs last, and what it returns replaces what the entry holds. Return only
  what you provide.
- The app receives the result as `existingServices`. If the app returns its own
  service for one of those keys, the app's wins and `pikkuServices` logs a
  warning.
- `requiredServices` says what to construct.
- Teardown is each service's `stop()`.
- It is host code and reads the whole `env`. An addon's services never do.

A module may also export a `serverLifecycle`, built with `pikkuServerLifecycle`.
A built entry runs it around the app's own lifecycle: its `beforeStart` and
`afterStart` run before the app's, its `beforeStop` and `afterStop` after. Use it
for work that needs the singletons to exist, such as starting queue workers, and
for work that must finish while the app's services are still up, such as
draining them.

```ts
import { pikkuServerLifecycle } from '@pikku/core/lifecycle'

export const serverLifecycle = pikkuServerLifecycle({
  beforeStart: ({ logger }) => hostQueue.startWorkers(logger),
  beforeStop: () => hostQueue.drain(),
})
```

**Choosing the module:**

- Deploy: the deploy provider implements `platformServicesModule(ctx)`.
- A standalone build: the host passes `--platformServices <module>` (also
  spelled `--platform-services`) to `pikku deploy plan`, `pikku deploy apply` or `pikku ci`. `pikku ci` hands it to
  its plan stage; a path is made absolute against the project first, and a
  package is resolved by the worktree's own install. The build refuses the flag
  when the provider names its own modules (every provider other than
  `standalone`), rather than building without it. `deploy apply --fromPlan`
  does not build, so it ignores the flag with a warning.
- `pikku dev` and `pikku serve`: whoever starts the command passes
  `--platform-services <module>`, a package specifier resolved from the project,
  or a path. They run its `createPlatformServices` only, not its
  `serverLifecycle`. It may not replace `kysely` when the project has a `db`
  section.
- There is no config key: the host chooses, not the project.

**Several modules.** Give `--platformServices` more than once to stack modules.
They run in the order given. Each one's `createPlatformServices` receives what
the entry and the modules before it returned. When two return the same key, the
later one wins and a warning names both. Their lifecycles start in that order and
stop in reverse. `composePlatformServices` and `composeServerLifecycles` in
`@pikku/core/lifecycle` do this, for a host that loads modules itself.

**NATS from the host.** `@pikku/queue-nats/platform-services` is a ready module.
With `NATS_URL` set, it connects as `connectNats` does: it attaches to the stage's
existing stream `pikku_<project>_<stage>` and never creates it. It reads
`NATS_USER`, `NATS_PASSWORD`, `PIKKU_PROJECT` and `PIKKU_STAGE`, and refuses to
start when one is missing. It returns `queueService`, `schedulerService` and
`natsLifecycle`, registers the queue workers in `beforeStart` and drains them in
`beforeStop`. Without `NATS_URL` it returns nothing, so the same build runs on
the in-memory queue anywhere. `@pikku/cli` depends on `@pikku/queue-nats`, so a
project that installs the CLI can name it:

```bash
pikku ci -p standalone --deploy --platformServices @pikku/queue-nats/platform-services
```

**Does this CLI take the flag?** An older CLI warns `Unknown option:
--platformServices (ignored)` and builds without the module. A host checks for
support first: `pikku deploy plan --help` lists `--platform-services`. After a
build, the plan result file (`--resultFile`) lists the resolved modules under
`platformServices`, and the unit directory holds `platform-services.gen.ts`.

On Cloudflare Workers, Cloudflare containers and the server entry, `createConfig`
receives the `variables` the module returns. In `pikku dev`, `pikku serve` and
standalone, the database is set up from the config before the module runs, so
`createConfig` does not see them.

## Providers (adapter authors)

A provider whose target needs its own services names a module:

```ts
platformServicesModule?(
  ctx: EntryGenerationContext
): string | readonly string[] | undefined
```

The build writes `platform-services.gen.ts` beside each unit's entry and sets
`ctx.platformServices`. The entry imports `createPlatformServices(env, runtime)`,
calls it, and passes the result to `createSingletonServices`. The file also
exports `serverLifecycle`, the modules' lifecycles composed in order, for an
entry that runs a server. A unit with no module gets no file. A provider that
takes the host's `--platformServices` returns them from this method; the build
refuses the flag for one that does not.

## Column coercion

When the app has a coercion map (from `pikku db generate`) and the platform
module returns a `kysely`, the generated file attaches `createCoercionPlugin`
from `@pikku/kysely` to it. A deployed query then returns the same Date, boolean
and parsed JSON values it does under `pikku dev`. See
[`db-column-annotations.md`](./db-column-annotations.md).
