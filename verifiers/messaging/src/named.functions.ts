import { pikkuSessionlessFunc } from '#pikku/function'

export const notifyDependents = pikkuSessionlessFunc<{ id: string }, string>({
  expose: true,
  func: async ({ graph: { infrastructure }, messaging: channels }, { id }) => {
    const { dependsOn } = infrastructure.scope('project')
    const targets = await dependsOn.incoming(infrastructure.node('service', id))
    const result = await channels.alerts.send({
      to: 'ops',
      text: String(targets.length),
    })
    return result.reference ?? ''
  },
})
