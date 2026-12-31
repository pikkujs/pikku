import { UnauthorizedError } from '#pikku/error'
import { pikkuFunc } from '#pikku/function'

const owner = (userId: string | undefined) => {
  if (!userId) throw new UnauthorizedError('Missing graph owner')
  return userId
}

export const linkDependency = pikkuFunc<
  { source: string; target: string },
  { added: boolean }
>({
  expose: true,
  func: async ({ graph }, { source, target }, { session }) => {
    const infra = graph.infrastructure
    const { dependsOn } = infra.scope(owner(session.userId))
    return {
      added: await dependsOn.connect(
        infra.node('service', source),
        infra.node('service', target)
      ),
    }
  },
})

export const unlinkDependency = pikkuFunc<
  { source: string; target: string },
  { removed: boolean }
>({
  expose: true,
  func: async ({ graph }, { source, target }, { session }) => {
    const infra = graph.infrastructure
    const { dependsOn } = infra.scope(owner(session.userId))
    return {
      removed: await dependsOn.disconnect(
        infra.node('service', source),
        infra.node('service', target)
      ),
    }
  },
})

export const listDependents = pikkuFunc<{ target: string }, { ids: string[] }>({
  expose: true,
  readonly: true,
  func: async ({ graph }, { target }, { session }) => {
    const infra = graph.infrastructure
    const { dependsOn } = infra.scope(owner(session.userId))
    const consumers = await dependsOn.incoming(infra.node('service', target), {
      depth: 2,
    })
    return { ids: consumers.map((node) => node.id).sort() }
  },
})
