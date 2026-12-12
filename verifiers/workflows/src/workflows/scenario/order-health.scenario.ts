import { pikkuScenario } from '#pikku/scenario'

export const orderHealthScenario = pikkuScenario<
  { orderId: string },
  { status: string; sameOrder: boolean }
>({
  title: 'Order health (scenario)',
  tags: ['scenario', 'ecommerce'],
  func: async (_services, data, { scenario, virtualUsers }) => {
    if (!virtualUsers?.customer || !virtualUsers?.ops) {
      throw new Error(
        'orderHealthScenario needs run virtual users (customer + ops) — pass them via startWorkflow options or `pikku scenario run`'
      )
    }

    const order = await scenario.do(
      'customer fetches the order',
      'orderGet',
      { orderId: data.orderId },
      { virtualUser: virtualUsers.customer }
    )

    const internal = await scenario.do('internal re-read', 'orderGet', {
      orderId: data.orderId,
    })

    const settled = await scenario.expectEventually(
      'ops sees the order settle',
      'orderGet',
      { orderId: data.orderId },
      // `String(x) === x` is `typeof x === 'string'`, which the DSL has no operator for.
      (out: { status: string }) =>
        String(out.status) === out.status && out.status.length > 0,
      { virtualUser: virtualUsers.ops, within: '5s', interval: 25 }
    )

    return { status: settled.status, sameOrder: order.id === internal.id }
  },
})
