declare const pikkuScenario: any

// Each of these is refused with PKU679, and none is compiled.
export const logs = pikkuScenario({
  func: async ({ logger }: any, _data: any, { scenario, virtualUsers }: any) => {
    logger.debug('starting')
    await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper })
  },
})
export const logsFromBody = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    logger.info({ event: 'x' })
    await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper })
  },
})
declare const logger: any
export const inlineClosure = pikkuScenario({
  func: async (_services: any, _data: any, { scenario }: any) => {
    await scenario.do('probe', async () => ({ status: 1 }))
  },
})
export const bareInvoke = pikkuScenario({
  func: async (_services: any, data: any, { virtualUsers }: any) => {
    await virtualUsers.maya.invoke('getJob', { jobId: data.id })
  },
})
export const converses = pikkuScenario({
  func: async (_services: any, _data: any, { virtualUsers }: any) => {
    const verdict = await virtualUsers.shopper.converse({ task: 'x' })
    if (!verdict.passed) throw new Error('no')
  },
})
export const clock = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    const stamp = Date.now()
    await scenario.do('a', 'rpcA', { stamp }, { virtualUser: virtualUsers.shopper })
  },
})
export const parses = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    const body = JSON.parse(data.text)
    await scenario.do('a', 'rpcA', body, { virtualUser: virtualUsers.shopper })
  },
})
export const anyVirtualUser = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    const [first] = Object.values(virtualUsers)
    await scenario.do('a', 'rpcA', {}, { virtualUser: first })
  },
})
export const unknownOption = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper, timeout: 5 })
  },
})
export const blockPredicate = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await scenario.expectEventually('a', 'rpcA', {}, (o: any) => { return o.ok }, { virtualUser: virtualUsers.shopper })
  },
})
export const regexMatch = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await scenario.expectError('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper, matches: /bad/ })
  },
})
export const callbackDestructure = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    const names = data.items.map(({ name }: any) => name)
    await scenario.do('a', 'rpcA', { names }, { virtualUser: virtualUsers.shopper })
  },
})
export const computedKey = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    await scenario.do('a', 'rpcA', { headers: { [data.header]: 'x' } }, { virtualUser: virtualUsers.shopper })
  },
})

// A virtual user is the scenario's own `virtualUsers`, or a name taken from it.
export const vuFromData = pikkuScenario({
  func: async (_services: any, data: any, { scenario }: any) => {
    await scenario.do('a', 'rpcA', {}, { virtualUser: data.alice })
  },
})
export const vuFromStepOutput = pikkuScenario({
  func: async (_services: any, _data: any, { scenario }: any) => {
    const r = await scenario.do('a', 'rpcA', {})
    await scenario.do('b', 'rpcB', {}, { virtualUser: r.alice })
  },
})
export const vuLookalike = pikkuScenario({
  func: async (_services: any, _data: any, { scenario }: any) => {
    const virtualUsers2: any = { alice: 1 }
    await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers2.alice })
  },
})
export const vuNested = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.alice.friend })
  },
})
export const vuShadowed = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    const who = virtualUsers.alice
    for (const who of data.list) {
      await scenario.do('a', 'rpcA', {}, { virtualUser: who })
    }
  },
})
export const vuDestructureDefault = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    const { admin = virtualUsers.shopper } = virtualUsers
    await scenario.do('a', 'rpcA', {}, { virtualUser: admin })
  },
})
export const vuShorthandUnknown = pikkuScenario({
  func: async (_services: any, data: any, { scenario }: any) => {
    const virtualUser = data.who
    await scenario.do('a', 'rpcA', {}, { virtualUser })
  },
})
export const predicateTwoParams = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await scenario.expectEventually('a', 'rpcA', {}, (o: any, extra: any) => o.ok && extra, { virtualUser: virtualUsers.shopper })
  },
})

// A step name is its graph node id, so two call sites cannot share one.
export const duplicateStepName = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await scenario.do('reads', 'rpcA', {}, { virtualUser: virtualUsers.shopper })
    await scenario.then('reads', 'seesIt', {}, { virtualUser: virtualUsers.shopper })
  },
})
export const duplicateExpectName = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await scenario.expectError('refuses', 'rpcA', {}, { virtualUser: virtualUsers.shopper })
    await scenario.expectError('refuses', 'rpcB', {}, { virtualUser: virtualUsers.shopper })
  },
})

// A parallel loop or list holds only steps: an assertion, a scheduled task or a context write is refused.
export const parallelExpectError = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    await Promise.all(data.items.map(async (x: any) => {
      await scenario.expectError('parallel refuses', 'rpcA', { x }, { virtualUser: virtualUsers.shopper })
    }))
  },
})
export const parallelScheduledTask = pikkuScenario({
  func: async (_services: any, data: any, { scenario }: any) => {
    await Promise.all(data.items.map(async (x: any) => {
      await scenario.runScheduledTask('sweep')
    }))
  },
})
export const parallelListExpect = pikkuScenario({
  func: async (_services: any, _data: any, { scenario, virtualUsers }: any) => {
    await Promise.all([
      scenario.expectError('listed refuses', 'rpcA', {}, { virtualUser: virtualUsers.shopper }),
      scenario.do('listed reads', 'rpcB', {}, { virtualUser: virtualUsers.shopper }),
    ])
  },
})
