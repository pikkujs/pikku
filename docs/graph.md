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

An addon declares and reads its own graphs the same way. It sees only its own
definitions, and the app supplies the provider. With none, the addon's other
functions still work, and the first use of a graph or provider method throws
`Named graphs require a graph service`. An addon using `graph` needs a service
factory for the app to be generated with the provider. Otherwise the host must
supply it.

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

## History

Declare a graph `temporal` to ask which relationships were in effect at a
moment, and what was known at a moment.

```ts
export const membership = defineGraph({
  name: 'membership',
  temporal: true,
  relations: { belongsTo: { from: 'person', to: 'team' } },
})
```

Every time is in epoch milliseconds. Each change records when it takes effect,
which you choose with `at`, and when it was recorded, which only the provider
sets. On 5 March a team records that Sam joined on 1 January:

```ts
const { belongsTo } = membership.use(graph, projectId)
const sam = membership.node('person', 'sam')
const core = membership.node('team', 'core')

await belongsTo.connect(sam, core, { at: january1 })

await belongsTo.at(february1).has(sam, core) // true
await belongsTo.at(february1, { knownAt: february1 }).has(sam, core) // false
```

- `connect(from, to, { at })` and `disconnect(from, to, { at })` add a record.
  An edge is in effect from a connect up to, not including, the next
  disconnect. `at` may be in the past or the future.
- `at(validAt, { knownAt })` returns a view with `has`, `outgoing` and
  `incoming`, with the same depth rules. Every hop of a walk is judged at the
  same moment, so a path whose edges never existed together is not returned.
- `has`, `outgoing` and `incoming` on the relation itself mean in effect now,
  with everything known.

With `at`, a write returns false only when the last record at that exact
instant already says the same, so it is safe to retry. Without `at` it records
nothing if the edge is already in that state now. Otherwise it takes effect at
the provider's current time, or at the start of the state it changes if the
clock reads earlier than that. A write never changes a record, only
[`anonymise` and `erase`](#retention-and-erasure) do. A backdated connect keeps
a disconnect that was already recorded for a later instant. To correct a
mistaken record, write the opposite change with the same `at`. Reads with an
earlier `knownAt` still show the mistake, which is what was known then.

A view without `knownAt` includes records added after you created it. Pass
`knownAt` to keep several reads consistent. A record time is assigned just
before its row is committed, so a `knownAt` within the last moments can still
gain a record that was in flight.

PostgreSQL uses the database's clock, so hosts with different clocks agree.
SQLite uses the clock of the process, and two processes on one file can differ.
"Now" allows for that: a record counts if its `at` has passed, or had already
passed when it was written, which the record remembers. So a clock that steps
back or runs behind does not lose a change made without `at`, or with an `at`
that had already passed. A change dated in the future stays
pending until the clock reaches it, and a disconnect made without `at` before
then does not cancel it. To cancel it, disconnect at the same `at`. A view from
`at(validAt)` compares `validAt` only.

Around the moment a scheduled change is due, processes with different clocks on
one SQLite file can briefly disagree about it, and a write made without `at` from
the slower one can be ignored.

Under `REPEATABLE READ` or `SERIALIZABLE`, a write in your own PostgreSQL
transaction can fail with `40001` when another writer changes the same edge.
Retry the transaction.

### History is not permission

That Sam was a member gives nobody access today. Authorize the caller with
present-day permission, then read history.

```ts
const member = membership.node('person', session.userId)
if (!(await belongsTo.has(member, core))) throw new ForbiddenError()
return belongsTo.at(february1).incoming(core)
```

### Starting history

A temporal graph keeps its records apart from the edges of a plain graph.
Adding `temporal: true` starts with an empty history, and there is no import.
To carry edges over, read them through a definition without `temporal` under
the same name, and call `connect` without `at` for each. They are then in effect
from the moment you adopted history, and unknown before it. Do not invent start
dates.

### Retention and erasure

`disconnect` does not erase anything: every record stays. Use it for a link
that was real and has ended. A single wrong link is corrected by the opposite
change with the same `at`. To take a node out of history, call one of two
methods on the bound graph, beside `node` and `scope`:

```ts
const sam = graph.membership.node('person', 'sam')
await graph.membership.anonymise(projectId, sam)

const testTeam = graph.membership.node('team', 'test-import')
await graph.membership.erase(projectId, testTeam)
```

- `anonymise(scope, node)` is for people. It replaces the node's ID with one new
  random ID in every record, on both ends. Nothing else changes, so reads of the
  present and the past, also with `knownAt`, give the same answers apart from
  the ID. The new ID is not returned.
- `erase(scope, node)` is for things that pollute the graph, such as test data,
  bad imports and mistakes. It deletes every record to or from the node.

Both match the graph, scope, node type and ID in every relation, including
relations since renamed or removed from the definition. A node of another type
with the same ID is untouched. Both return whether anything was found, and apply
completely or not at all. Only temporal graphs have them.

What they do not do:

- Anonymising removes the identifier, not the pattern of links, which can still
  point to someone.
- Stop writes for the node first. A connect or disconnect running at the same
  time can leave a record under the old ID. Calling again cleans it up, under a
  different random ID.
- One call covers one graph, one scope and one node type. A node type that the
  definition no longer names is refused.
- A graph that was ordinary before it became temporal still has its old links in
  `pikku_graph_edges`. Remove them with `disconnect` through the definition
  without `temporal`, under the same name.
- Your own record of the person is yours to delete.
- Backups keep the old records until they expire.

Nothing expires by itself, so the table otherwise only grows.

## Looking at what is stored

With `@pikku/addon-admin` wired, someone holding `admin:graph:read` can call:

- `admin:graphListRelations({ cursor?, limit? })` for the relations and scopes
  that hold edges, a page at a time. `temporal` says which keep history.
- `admin:graphEdges({ graph, scope, relation, from, to, temporal, cursor?, limit? })`
  for the IDs one relation links. For a temporal graph, `validAt` and `knownAt`
  choose the moment, and each link says since when it is in effect.

They cross every scope and show who is linked to whom, so grant them with care.
A graph stores no names for its nodes, only types and IDs. Wiring the addon does
not create the tables: an app without a graph answers `available: false`.

## Storage

When a function requests `graph`, a local project with an open SQLite or
PostgreSQL database uses `KyselyGraphService`. Run `pikku db generate` and
`pikku db migrate` before starting the project. Boot checks for both
`pikku_graph_edges` and `pikku_graph_history`, whether or not a graph is
temporal, and fails with migration instructions if either is missing.
The first holds one row per edge, with a reverse index for incoming lookups.
Temporal graphs use the second, one row per change. A deep walk over history
does much more work than a plain one.
Both engines use standard SQL and need no graph extension. PostgreSQL walks can
be very slow after a bulk load until autoanalyze has run. Run `ANALYZE` on both
tables after loading.

Processes that share a database and scope see the same relationships. Without
an open database, `InMemoryGraphService` keeps edges until the process exits.
It is for development and tests only, including its history.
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

`catalog` is optional, here and on `temporal`: it lists the relations and edges
a store holds, for the admin functions above.

A provider that keeps history also supplies `temporal`, a
`TemporalGraphStore`. Without it, binding a temporal graph throws. Run the
conformance suite from `@pikku/test` against it:

```ts
import { defineServiceTests } from '@pikku/test'

defineServiceTests({
  name: 'my graph',
  services: {
    temporalGraphService: async (now) => new MyGraphService({ now }),
  },
})
```

Run `pikku doc defineGraph` for an example in a shop. Use `pikkuFlow` to
declare executable workflows. The `pikku graph` command inspects project metadata.
