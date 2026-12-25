import { pikkuFeature, pikkuScenario, pikkuScenarioStep } from '#pikku/scenario'

export const expectsDependents = pikkuScenarioStep<
  { ids: string[]; expected: string[] },
  void
>({
  name: 'expectsDependents',
  description:
    'Checks the exact set of affected services, including duplicates',
  default: async (_services, { ids, expected }) => {
    if (JSON.stringify(ids) !== JSON.stringify([...expected].sort())) {
      throw new Error(`Expected [${expected}], got [${ids}]`)
    }
  },
})

export const dependencyImpactScenario = pikkuScenario<void, void>({
  title: 'A dependency change affects only the owner’s infrastructure',
  tags: ['scenario', 'graph'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const db = await scenario.given('a database', 'mintsUniqueId')
    const api = await scenario.given('an API', 'mintsUniqueId')
    const site = await scenario.given('a site', 'mintsUniqueId')
    await scenario.do(
      'the API uses the database',
      'linkDependency',
      { source: api.id, target: db.id },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.do(
      'the site uses the API',
      'linkDependency',
      { source: site.id, target: api.id },
      { virtualUser: virtualUsers.admin }
    )
    const impact = await scenario.do(
      'the owner checks the impact',
      'listDependents',
      { target: db.id },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then(
      'both services depend on the database',
      'expectsDependents',
      { ids: impact.ids, expected: [api.id, site.id] }
    )
    const other = await scenario.do(
      'another user checks the same identifier',
      'listDependents',
      { target: db.id },
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then('the second graph is empty', 'expectsDependents', {
      ids: other.ids,
      expected: [],
    })
    await scenario.do(
      'the site stops using the API',
      'unlinkDependency',
      { source: site.id, target: api.id },
      { virtualUser: virtualUsers.admin }
    )
    const remaining = await scenario.do(
      'the owner checks again',
      'listDependents',
      { target: db.id },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then('only the API remains', 'expectsDependents', {
      ids: remaining.ids,
      expected: [api.id],
    })
    await scenario.do(
      'the API retires its database',
      'unlinkDependency',
      { source: api.id, target: db.id },
      { virtualUser: virtualUsers.admin }
    )
  },
})

export const graphFeature = pikkuFeature({
  name: 'Scoped dependency graphs',
  description:
    'Track direct and indirect dependencies across authenticated requests',
  tags: ['graph'],
  scenarios: [dependencyImpactScenario],
})
