import { defineGraph, type GraphNode } from '@pikku/core/graph'
import type { CoreSingletonServices } from '@pikku/core/types'

const infrastructure = defineGraph({
  name: 'infrastructure',
  relations: {
    dependsOn: { from: 'api', to: 'database' },
    calls: { from: 'api', to: 'api' },
  },
})

// Compiled against the public package exports, never executed.
export async function verifyGraph({ graph }: Required<CoreSingletonServices>) {
  const { dependsOn, calls } = infrastructure.use(graph, 'project')
  const api = infrastructure.node('api', 'shop')
  const database = infrastructure.node('database', 'stock')
  await dependsOn.connect(api, database)
  const databases: GraphNode<'database'>[] = await dependsOn.outgoing(api)
  const apis: GraphNode<'api'>[] = await dependsOn.incoming(database)
  await calls.incoming(api, { depth: 3 })
  // @ts-expect-error a dependency starts at an API
  await dependsOn.connect(database, api)
  // @ts-expect-error a call cannot target a database
  await calls.disconnect(api, database)
  // @ts-expect-error an API-to-database relationship cannot be chained
  await dependsOn.outgoing(api, { depth: 2 })
  // @ts-expect-error the definition has no such node type
  infrastructure.node('person', 'sam')
  // @ts-expect-error the definition has no such relation
  infrastructure.use(graph, 'project').follows
  return { databases, apis }
}
