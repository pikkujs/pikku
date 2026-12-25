# Typed relationships

A graph holds directed edges between application-owned objects. Each node is a
`{ type, id }` reference. Keep documents, versions, permissions and other data
in the systems that own them.

```ts
// social.graph.ts
import { defineGraph } from '@pikku/core/graph'

export const people = defineGraph({
  name: 'social',
  description: 'Following and team membership',
  relations: {
    follows: { from: 'person', to: 'person' },
    belongsTo: { from: 'person', to: 'team' },
  },
})
```

Run `pikku`. The declaration's name gives functions a typed `graph.social`.
The host provides graph storage once. Each request still chooses an authorized
scope. For example, a personal address book can keep each user's edges private.

```ts
// address-book.functions.ts
import { pikkuFunc } from '#pikku/function'
import { UnauthorizedError } from '#pikku/error'

export const listFollowing = pikkuFunc<void, { ids: string[] }>({
  readonly: true,
  func: async ({ graph }, _, { session }) => {
    if (!session.userId) throw new UnauthorizedError('Missing graph owner')
    const social = graph.social
    const { follows } = social.scope(session.userId)
    const me = social.node('person', session.userId)
    return { ids: (await follows.outgoing(me)).map((node) => node.id) }
  },
})
```

For shared relationships, use an authorized workspace or project ID. Check
access to both endpoints before editing an edge. A scope separates data and
does no authorization of its own. Outside a generated function you can use
`people.use(provider, workspaceId)` directly.

## Selecting providers for deployment

Pikku tracks reads such as `graph.social`, `messaging['alerts']` and
`const { alerts } = messaging`. Export each `defineGraph` or outbound
`wireMessaging` registration from its own module so it can be omitted
independently. Other imports of that module still run its top-level code.
Inbound routes and listeners and side-effect-only registrations stay wired.

Generated `requiredNamedServices` lists individual names alongside
`requiredSingletonServices`. Only functions retained in this deployment
contribute runtime provider imports. Types remain available while authoring.

Dynamic selection such as `messaging[channel]` or passing the registry to
a helper fails inspection with `PKU958`. Prefer passing a specific provider
to the helper. When runtime selection is intentional, opt in on that function.

```ts
export const notify = pikkuFunc<{ channel: 'alerts' | 'sms' }, void>({
  dynamicServices: ['messaging'],
  func: async ({ messaging }, { channel }) => {
    await messaging[channel].send({ to: 'ops', text: 'Ready' })
  },
})
```

This keeps all declared messaging providers for deployments containing
`notify`. Graph selection is still checked independently. Use the same
opt-out for `messaging.send` when routing between declared providers.

## Reading and writing

- `connect(source, target)` returns true for a new edge. Repeating it returns false.
- `disconnect(source, target)` returns true when it removes an edge.
- `has(source, target)` checks for a direct connection.
- `outgoing(source)` returns targets. `incoming(target)` returns sources.
  Both return distinct references in unspecified order.

Queries follow one hop by default. For a relation between nodes of the same
type, pass a positive integer depth to follow up to that many hops.

```ts
const affected = await infrastructure.dependsOn.incoming(database, { depth: 3 })
```

If an API depends on the database and a website depends on the API, both appear
in the result. Multiple paths to the same service yield one reference. A cycle
back to the starting node only includes it if it also has a direct self-edge.
The results describe reachability. An application that needs execution order
must decide how to handle cycles.

The graph rejects empty names, scopes and IDs. TypeScript infers the valid
node types for each relation and direction. The same endpoint constraints
are checked at runtime. Connecting two IDs does not check whether the
referenced records exist. Removing a record does not remove its edges.

## Storage

When a function requests `graph`, a local project with an open SQLite or
PostgreSQL database uses `KyselyGraphService`. Run `pikku db generate` and
`pikku db migrate` before starting the project. Boot checks for
`pikku_graph_edges` and fails with migration instructions if it is missing.
The table holds one row per edge. A reverse index supports incoming lookups.
Both engines use standard SQL and need no graph extension.

Processes that share a database and scope see the same relationships. Without
an open database, `InMemoryGraphService` keeps edges until the process exits.
A provider supplied by the host takes precedence in either case.

For a custom host, pass a Pikku Kysely connection with `CamelCasePlugin` to
the service. Supply the initialized instance as `graph` in the host's services.

```ts
import { KyselyGraphService } from '@pikku/kysely'

const graph = new KyselyGraphService(kysely)
await graph.init()
const social = people.use(graph, workspaceId)
```

Implement `GraphService` from `@pikku/core/graph` and supply it under
`graph` in `pikkuPlatformServices`. Isolate every combination of graph name,
scope, relation name and endpoint types. Treat each component and ID as
opaque. Enforce unique directed edges atomically. Resolve a bounded traversal
in one `related` call. Core passes the direction and depth to the provider.
Changing a name or endpoint type selects a different namespace.

Run `pikku doc defineGraph` for an example in a shop. Use `pikkuFlow` to
declare executable workflows. The `pikku graph` command inspects project metadata.
