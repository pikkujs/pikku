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
  async (config, existingServices) => ({
    config,
    queueService: existingServices.queueService,
    todoStore: new TodoStore(existingServices.logger),
  })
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

It always holds a `logger`, `variables` and `secrets`, and a `schema` when the
project has `@pikku/schema-cfworker` or `@pikku/schema-ajv`. The generated
`pikkuServices` builds any the host did not pass: a console logger, the
variables of `process.env`, secrets read from those variables, and the schema
package's service. Every entry (`pikku dev`, `pikku serve`, a deployed unit, a
`start.ts` of your own) calls the factory through it, so the factory hands them
on rather than building them. Wrap the host's to type them:
`new TypedVariablesService(existingServices.variables)`. The services come back
to the runtime whether or not the factory returns them.

Teardown is the service's own `stop()` on the value you return.
`stopSingletonServices` calls it in reverse of the order services were built,
addon packages first. Work to do once the server is up belongs in
`pikkuServerLifecycle`.

A service whose settings are missing at startup should throw. Do not fall back to
a stub.

### Internal services come from the platform

A key of `CoreSingletonServices` (`content`, `queueService`, `kysely`,
`cache`, `eventHub`, `workflowService`, `messaging` and the rest) is an
interface Pikku itself calls. The app's `pikkuServices` does not build one:

- Hand on the host's: `queueService: existingServices?.queueService`, a name
  destructured from `existingServices`, or `undefined`.
- Or wrap the host's own service for that key:
  `cache: new TypedCacheService(existingServices.cache)`.
- Or, for `messaging` only, add to it:
  `messaging: { ...existingServices.messaging!, ...registry }`.
- Add services of the app's own (`todoStore` above) freely.

Anything else is `PKU726`, an error: `new S3Content(...)`, a module-level
instance, a wrapper around a different service, and a fallback such as
`existingServices?.queueService ?? new InMemoryQueueService()`. The fallback is
flagged too: it is the app choosing a backend, just only when the host did not.
The backend belongs in a [platform services module](#host-platform-services).

`config`, `logger`, `variables`, `secrets` and `schema` are no exception: the
runtime passes all of them (see above). `config` is the factory's first
parameter, so return that parameter; a different object is `PKU726` too, and
belongs in `createConfig`.

`messagingHost` is the app's to build: it serves the app's own messages to the
people the app lets manage them. Its `messaging` still extends the host's, which
carries `messaging.email` (see [messaging](./messaging.md)).

`jwt` is the other key the app builds. No runtime has a default for it: the
signing keys are the app's (which secrets, which key ids, rotation), and an
invented one would sign tokens no other instance accepts. Build it over the
host's secrets, `new JoseJWTService(() => keysFrom(existingServices.secrets))`,
or have a platform services module return one.

Addon factories (`pikkuAddonServices`) are not checked. The check reads the
returned object literals, the objects spread into them, and the locals they
name; a value it cannot trace to `existingServices` counts as built.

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
  warning. For an internal service, building one is `PKU726` at codegen (see
  above).
- `services.secrets` is always there: what an earlier module returned, or else
  the app's own, read from its variables. A module can put a vault before them
  and return the result as `secrets`.
- `requiredServices` says what to construct.
- Teardown is each service's `stop()`.
- It is host code and reads the whole `env`. An addon's services never do.

A host that wants the messages of an app, such as a Studio showing what an app
sends while it is being built, returns a `messageDeliveryService`:

```ts
import type { MessageDeliveryService } from '@pikku/core/services'

class InboxDeliveryService implements MessageDeliveryService {
  constructor(private readonly url: string) {}

  async deliver(message) {
    const { id } = await keep(this.url, message)
    return { reference: id }
  }
}
```

Everything the app sends with `messaging` then goes to it in place of the
provider: `{ provider, input }` for a direct send (`messaging.slack.send`), and
`{ provider, to, content, deliveryId }` for one a route sent. The app is told
its `reference`, also as `messageId`. When it throws the send fails, and the
message never goes to the provider instead. Without one each provider sends.

It does not get a reply in an inbound conversation, another method of a provider
(`sendBatch`), or what an app sends without `messaging`. A send on what
`wireMessaging` returned, imported from its file, is reported as `PKU959`. Under
`pikku dev --test` the service is not used, so a test can read the emails.

A module may also export a `serverLifecycle`, built with `pikkuServerLifecycle`.
A built entry, `pikku dev` and `pikku serve` run it around the app's own
lifecycle: its `beforeStart` and `afterStart` run before the app's, its
`beforeStop` and `afterStop` after. Start work that takes requests or jobs, such
as queue workers, in `afterStart`: by then the singletons exist and the app's
`beforeStart` (a seed, a schema probe) has finished. Drain in `beforeStop`,
which runs while the app's services are still up.

```ts
import { pikkuServerLifecycle } from '@pikku/core/lifecycle'

export const serverLifecycle = pikkuServerLifecycle({
  afterStart: ({ logger }) => hostQueue.startWorkers(logger),
  beforeStop: () => hostQueue.drain(),
})
```

- A start hook that fails stops what already started (their `beforeStop` and
  `afterStop`, in reverse) before the process exits, so a host's workers are
  drained rather than cut off.
- A stop hook that fails does not skip the others. Every one runs, and the first
  error is reported once they have.

**Choosing the module:**

- Deploy: the deploy provider implements `platformServicesModule(ctx)`.
- A standalone build: the host passes `--platformServices <module>` (also
  spelled `--platform-services`) to `pikku deploy plan`, `pikku deploy apply` or
  `pikku ci`.
  - `pikku ci` needs `-p` with it, and hands it to its plan stage. A path inside
    the project is moved into the worktree, so the build uses the file from the
    commit under test. A path outside the project is made absolute. A package is
    resolved by the worktree's own install.
  - The modules are chosen when the build is made: `deploy apply --fromPlan`
    does not build, so it ignores the flag with a warning.
- `pikku dev`, `pikku serve` and `pikku scenario run --spawn`: whoever starts the
  command passes `--platform-services <module>`, repeatable, the same way.
  `scenario run --spawn` hands each module, in order, to the `pikku dev` it
  starts, which resolves and refuses it as it would on its own. Without
  `--spawn` there is no server to hand it to, and the option is refused. A
  project whose core services (variables, secrets, logger, schema) live in a
  platform services module needs it to run its scenarios against them. A module may not
  replace `kysely` when the project has a `db` section.
- There is no config key: the host chooses, not the project. An app cannot
  pick a content, queue or cache backend for a deployed build itself; it gets
  the host's, or none.

**Which backends get them.** Each backend whose provider takes the host's
modules (`standalone`) gets them. A backend on any other provider is built
without them, and a warning names it. When no backend of the run takes them,
the run is refused before anything builds or deploys. To give modules to one
backend only, pass `--backend <name>`.

**How a module is resolved.**

- A path is read from the project. A package is resolved from the project, so
  the bundle uses the project's own `@pikku/core`. A package the project cannot
  see is resolved from the CLI's own install, which works only for an
  npm-installed CLI; a compiled `pikku` binary has no install of its own, so add
  the package to the project's dependencies.
- The build refuses a module named twice (the same path twice, or a package and
  its own file): it would run, and connect, twice.
- A module from the host's own files may bring everything it needs. When its
  imports reach another `@pikku/core` than the project's, it is bundled into the
  project's `node_modules/.cache/pikku/host-modules` and runs on the project's.
  So a host can inject an add-on that the project does not list.
- The build refuses a module that has to be bundled and whose
  `peerDependencies` do not allow the project's `@pikku/core`, older or newer,
  and a project whose `@pikku/core` is too old to run host modules.
- A bundled module is one file in the project's cache. It cannot read files
  beside itself (`import.meta.url`, `__dirname`), and two entry files of one
  package share no state: export `createPlatformServices` and the
  `serverLifecycle` that goes with it from the same file.
- The build loads each module once, and refuses one that exports neither
  `createPlatformServices` nor `serverLifecycle`. Loading runs the module's
  top-level code, so keep a module's work inside its exports.
- Warnings in the deployed bundle name a module by its package path, or by its
  path from the unit, not by the build machine's absolute path. The plan result
  file lists the resolved absolute paths.

**Several modules.** Give `--platformServices` more than once to stack modules.
They run in the order given. Each one's `createPlatformServices` receives what
the entry and the modules before it returned. When two return the same key, the
later one wins and a warning names both. Their lifecycles start in that order and
stop in reverse.

A host module may sit inside the project's source when the run names it: its
`serverLifecycle` runs once, as the host's, and is not taken for the app's. A
module there that the run does not name is just another `pikkuServerLifecycle`
export to the inspector, and with two of them the app's own lifecycle is not
found; keep such files out of the project or list them under `ignoreFiles`.

**NATS from the host.** `@pikku/queue-nats/platform-services` is a ready module.
With `NATS_URL` set, it connects as `connectNats` does: it attaches to the stage's
existing stream `pikku_<project>_<stage>` and never creates it. It reads
`NATS_USER`, `NATS_PASSWORD`, `PIKKU_PROJECT` and `PIKKU_STAGE`, and refuses to
start when one is missing. It returns `queueService`, `schedulerService` and
`natsLifecycle`. It registers the queue workers in `afterStart`. In
`beforeStop` it stops taking queue jobs and recurring fires and waits up to 10
seconds for the ones running; after that it warns and shutdown goes on. A job
that finishes before the connection closes is still acknowledged; one that does
not may be redelivered after its `ack_wait` (15 minutes by default) and run
again, so keep jobs idempotent. Without
`NATS_URL` it returns nothing, so the same build runs on the in-memory queue
anywhere. `@pikku/cli` depends on `@pikku/queue-nats`, so a project that
installs the CLI from npm can name it:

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

## Naming a provider from the host

A host that owns a provider (a hosting platform's private build of a deploy
adapter) does not have to edit the project to use it. `--providerModules
<provider>=<package or path>` on `pikku deploy plan`, `pikku deploy apply` and
`pikku ci` lays that module over `deploy.providers` for the run, so
`-p cloudflare` loads the host's module and the project's `package.json` and
`pikku.config.json` stay as committed. A path is read from the project root;
under `pikku ci` a path outside the project stays absolute and one inside it
moves into the worktree, as `--platformServices` does. Repeat the flag for
several providers. `pikku ci` needs `-p` with it.

```bash
pikku ci -p cloudflare --providerModules cloudflare=/opt/host/deploy-cloudflare/dist/index.js
```

The module is imported from where it lives, so its own dependencies resolve
from its own `node_modules`.

## Providers (adapter authors)

A provider whose target needs its own services names a module:

```ts
platformServicesModule?(
  ctx?: EntryGenerationContext
): string | readonly string[] | undefined
```

It is also called once without `ctx`, before anything builds, to check whether
the provider takes the modules a host passed. A provider that takes them returns
them whatever the context, and a provider must not throw without one; one that
does counts as not taking them.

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

## Cache

`cache` is the generated `TypedCacheService` over a backend, typed by the caches declared with `defineCache`. The app wraps the host's backend, `new TypedCacheService(existingServices.cache)`; building the backend itself (`InMemoryCacheService`, Redis, Cloudflare KV) is `PKU726`. `pikku dev` passes one; a deployed build has one only when a platform services module returns it. Every ttl is whole seconds, at least 60; see [`cache.md`](./cache.md).
