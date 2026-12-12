declare const pikkuScenario: any
declare const pikkuWorkflowFunc: any

// A scenario body compiles under the DSL rules. Every scenario call has a node:
// given/when/then, do, expectEventually (with its predicate), expectError,
// expectService, expectScore, runScheduledTask, and writes to scenario.context.
export const everyCall = pikkuScenario({
  title: 'Every scenario call',
  tags: ['scenario'],
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    if (!virtualUsers?.shopper || !virtualUsers?.admin) {
      throw new Error('needs the shopper and admin virtual users')
    }
    const shopper = virtualUsers.shopper
    const { admin, support: agent } = virtualUsers
    const order = await scenario.do('places an order', 'placeOrder', { sku: data.sku, n: 2 }, { virtualUser: shopper, retries: 1 })
    const basket = await scenario.given('has a basket', 'hasABasket', { orderId: order.id }, { virtualUser: shopper, description: 'owns a basket' })
    await scenario.when('pays', 'pays', { orderId: order.id }, { virtualUser: shopper })
    const settled = await scenario.expectEventually(
      'the order settles',
      'getOrder',
      { id: order.id },
      (o: { status: string }) => o.status === 'paid' && Boolean(o.status),
      { virtualUser: admin, within: '5s', interval: 50 }
    )
    const message = await scenario.expectError('refuses a bad sku', 'placeOrder', { sku: '' }, { virtualUser: shopper, matches: 'sku' })
    await scenario.expectService('sends the email', 'emailService.send', { virtualUser: admin, calledWith: { to: 'a@b.c' }, times: 1 })
    const grade = await scenario.expectScore('answers briefly', order.runId, 'brevity', { atLeast: 0.8, atMost: 1, virtualUser: agent })
    await scenario.runScheduledTask('sweepOrders')
    scenario.context.orderId = order.id
    for (const sku of data.skus) {
      await scenario.then(`sees ${sku}`, 'seesItem', { sku }, { virtualUser: shopper })
    }
    await scenario.then('order is paid', 'seesOrderPaid', { id: order.id, basket: JSON.stringify(basket) }, { virtualUser: shopper })
    return { id: order.id, status: settled.status, message, score: grade.score }
  },
})

// The catch binding carries `status` as well as name, message and code.
export const refusal = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let status = 0
  try {
    await workflow.do('call', 'rpcCall', {})
  } catch (e) {
    status = e.status ?? 0
  }
  return { status, shown: JSON.stringify({ status }), flag: Boolean(status) }
})

// A literal 0, false, '' or null in an option is a value: `times: 0` means never
// called and `atLeast: 0` is a bound, so none of them may read as absent.
export const falsyOptions = pikkuScenario({
  title: 'Falsy options',
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    const virtualUser = virtualUsers.admin
    const run = await scenario.do('starts', 'startRun', 0, { virtualUser })
    await scenario.expectEventually('settles', 'getRun', null, (o: any) => o.done, { virtualUser, within: 0, interval: 0 })
    await scenario.expectError('refuses', 'startRun', false, { virtualUser, matches: '' })
    await scenario.expectService('never emails', 'emailService.send', { virtualUser, calledWith: null, times: 0 })
    await scenario.expectScore('is graded low', run.runId, 'brevity', { virtualUser, atLeast: 0, atMost: 0, reference: '' })
  },
})

// `return await` makes the call's result the scenario's output.
export const returnsADo = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    return await scenario.do('reads', 'getOrder', { id: data.id }, { virtualUser: virtualUsers.shopper })
  },
})
export const returnsEventually = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    return await scenario.expectEventually('settles', 'getOrder', { id: data.id }, (o: any) => o.done, { virtualUser: virtualUsers.shopper })
  },
})

// A scenario reads its run's id and name off the wire, and destructures its
// input and a step result like a workflow does.
export const runIdAndDestructuring = pikkuScenario({
  title: 'Run id and destructuring',
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    const { sku, buyer: { note } } = data
    const { id, total } = await scenario.when('places', 'placeOrder', { sku, note, run: scenario.runId }, { virtualUser: virtualUsers.shopper })
    await scenario.then('sees it', 'getOrder', { id, total, name: scenario.name }, { virtualUser: virtualUsers.shopper })
    return { id, runId: scenario.runId }
  },
})

// What a step calls is fixed when the scenario compiles: a let or a template
// names the function by its text, so it is refused; a const of a literal is
// its value.
const PLACE = 'placeOrder'
export const fixedTargets = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    await scenario.when('places', PLACE, { sku: data.sku }, { virtualUser: virtualUsers.shopper, retries: data.n })
    await scenario.then('sees it', 'getOrder', { sku: data.sku }, { virtualUser: virtualUsers.shopper })
  },
})
export const letTarget = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    let step = 'placeOrder'
    if (data.other) {
      step = 'getOrder'
    }
    await scenario.when('places', step, { sku: data.sku }, { virtualUser: virtualUsers.shopper })
    await scenario.expectError('fails', `get${data.kind}`, {}, { virtualUser: virtualUsers.shopper })
  },
})
const SCENARIO_OPTION = 'virtualUser'
export const computedOptionKey = pikkuScenario({
  func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {
    await scenario.when('places', 'placeOrder', { sku: data.sku }, { [SCENARIO_OPTION]: virtualUsers.shopper })
    await scenario.then('sees it', 'getOrder', { sku: data.sku }, { virtualUser: virtualUsers.shopper })
  },
})
