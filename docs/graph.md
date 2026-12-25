# Typed relationships

A graph holds directed edges between application-owned objects. Each node is a
`{ type, id }` reference. Keep documents, versions, permissions and other data
in the systems that own them.

```ts
import { defineGraph, type GraphService } from '@pikku/core/graph'

const people = defineGraph({
  name: 'social',
  description: 'Following and team membership',
  relations: {
    follows: { from: 'person', to: 'person' },
    belongsTo: { from: 'person', to: 'team' },
  },
})

async function follow(graph: GraphService, workspaceId: string) {
  const social = people.use(graph, workspaceId)
  const alex = people.node('person', 'alex')
  const sam = people.node('person', 'sam')
  await social.follows.connect(alex, sam)
  return social.follows.incoming(sam)
}
```

In a Pikku function, destructure `{ graph }` from services. Bind the definition
to a scope the caller can access. For shared relationships, use an authorized
workspace or project ID. For private relationships, use the authenticated
user ID. Check access to both endpoints before editing an edge. A scope
separates data and does no authorization of its own.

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
