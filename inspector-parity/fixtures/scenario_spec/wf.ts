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
