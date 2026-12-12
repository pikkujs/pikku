import { pikkuScenario } from '#pikku/scenario'

/**
 * One call of each kind the scenario wire has. The scenario compiles to a graph
 * and runs from it, so what it asks of the wire is exactly what these calls say.
 */
export const everyCallScenario = pikkuScenario<
  { orderId: string },
  { status: string; refusal: string; score: number }
>({
  title: 'Every scenario call (scenario)',
  tags: ['scenario', 'compiled'],
  func: async (_services, data, { scenario, virtualUsers }) => {
    if (!virtualUsers?.customer || !virtualUsers?.ops) {
      throw new Error(
        'everyCallScenario needs the customer and ops virtual users'
      )
    }
    const order = await scenario.do(
      'customer fetches the order',
      'orderGet',
      { orderId: data.orderId },
      { virtualUser: virtualUsers.customer }
    )
    const settled = await scenario.expectEventually(
      'ops sees the order settle',
      'orderGet',
      { orderId: data.orderId },
      (out: { status: string }) => out.status === 'processing',
      { virtualUser: virtualUsers.ops, within: '5s', interval: 25 }
    )
    const refusal = await scenario.expectError(
      'the unknown order is refused',
      'orderGet',
      { orderId: 'missing' },
      { virtualUser: virtualUsers.ops }
    )
    await scenario.expectService(
      'the email stub recorded the send',
      'emailService.send',
      {
        virtualUser: virtualUsers.ops,
        calledWith: { to: order.customerId },
        times: 1,
      }
    )
    const grade = await scenario.expectScore(
      'the answer is graded',
      'run-1',
      'brevity',
      { atLeast: 0.5, virtualUser: virtualUsers.ops }
    )
    return { status: settled.status, refusal, score: grade.score }
  },
})

/** `return await scenario.do(...)` makes the call's result the scenario's output. */
export const returnsCallScenario = pikkuScenario<
  { orderId: string },
  { id: string }
>({
  title: 'Returns a call (scenario)',
  tags: ['scenario', 'compiled'],
  func: async (_services, data, { scenario, virtualUsers }) => {
    if (!virtualUsers?.customer) {
      throw new Error('returnsCallScenario needs the customer virtual user')
    }
    return await scenario.do(
      'customer fetches the order',
      'orderGet',
      { orderId: data.orderId },
      { virtualUser: virtualUsers.customer }
    )
  },
})
