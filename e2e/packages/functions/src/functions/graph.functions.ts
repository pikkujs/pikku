import { UnauthorizedError } from '#pikku/error'
import { defineGraph, type GraphService } from '@pikku/core/graph'
import { pikkuFunc } from '#pikku/function'

const infrastructure = defineGraph({
  name: 'infrastructure',
  relations: { dependsOn: { from: 'service', to: 'service' } },
})

const dependenciesFor = (graph: GraphService, owner: string | undefined) => {
  if (!owner) throw new UnauthorizedError('Missing graph owner')
  return infrastructure.use(graph, owner).dependsOn
}

const service = (id: string) => infrastructure.node('service', id)

export const linkDependency = pikkuFunc<
  { source: string; target: string },
  { added: boolean }
>({
  expose: true,
  func: async ({ graph }, { source, target }, { session }) => {
    const dependsOn = dependenciesFor(graph, session.userId)
    return { added: await dependsOn.connect(service(source), service(target)) }
  },
})

export const unlinkDependency = pikkuFunc<
  { source: string; target: string },
  { removed: boolean }
>({
  expose: true,
  func: async ({ graph }, { source, target }, { session }) => {
    const dependsOn = dependenciesFor(graph, session.userId)
    return {
      removed: await dependsOn.disconnect(service(source), service(target)),
    }
  },
})

export const listDependents = pikkuFunc<{ target: string }, { ids: string[] }>({
  expose: true,
  readonly: true,
  func: async ({ graph }, { target }, { session }) => {
    const dependsOn = dependenciesFor(graph, session.userId)
    const consumers = await dependsOn.incoming(service(target), { depth: 2 })
    return { ids: consumers.map((node) => node.id).sort() }
  },
})
