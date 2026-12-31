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
  // @ts-expect-error an ordinary graph has no history
  dependsOn.at(0)
  // @ts-expect-error an ordinary write takes no time
  await dependsOn.connect(api, database, { at: 0 })
  // @ts-expect-error an ordinary write takes no time
  await dependsOn.disconnect(api, database, { at: 0 })
  return { databases, apis }
}

const deployments = defineGraph({
  name: 'deployments',
  temporal: true,
  relations: {
    dependsOn: { from: 'api', to: 'database' },
    calls: { from: 'api', to: 'api' },
  },
})

export async function verifyTemporalGraph({
  graph,
}: Required<CoreSingletonServices>) {
  const { dependsOn, calls } = deployments.use(graph, 'project')
  const api = deployments.node('api', 'shop')
  const database = deployments.node('database', 'stock')
  await dependsOn.connect(api, database, { at: 0 })
  await dependsOn.disconnect(api, database)
  const then = dependsOn.at(0, { knownAt: 1 })
  const databases: GraphNode<'database'>[] = await then.outgoing(api)
  const apis: GraphNode<'api'>[] = await then.incoming(database)
  await calls.at(0).incoming(api, { depth: 3 })
  // @ts-expect-error a view of the past cannot write
  await then.connect(api, database)
  // @ts-expect-error a view of the past cannot write
  await then.disconnect(api, database)
  // @ts-expect-error the record time is the provider's to choose
  await dependsOn.connect(api, database, { recordedAt: 0 })
  // @ts-expect-error times are epoch milliseconds
  dependsOn.at(new Date())
  // @ts-expect-error an API-to-database relationship cannot be chained
  await then.outgoing(api, { depth: 2 })
  // @ts-expect-error a dependency starts at an API
  await then.has(database, api)
  const bound = deployments.bind(graph)
  const removed: boolean[] = [
    await bound.anonymise('project', api),
    await bound.erase('project', database),
  ]
  // @ts-expect-error the definition has no such node type
  await bound.erase('project', { type: 'person', id: 'sam' })
  // @ts-expect-error an ordinary graph has no history to remove from
  void infrastructure.bind(graph).erase
  return { databases, apis, removed }
}
