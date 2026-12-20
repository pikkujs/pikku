import { pikkuFunc } from '#pikku/function'

export const readDailySales = pikkuFunc({
  expose: true,
  readonly: true,
  scopes: ['reports:read'],
  description:
    'Read paid orders, revenue and the top five items for the previous day.',
  func: async ({ kysely }) => {
    const yesterday = new Date()
    yesterday.setUTCDate(yesterday.getUTCDate() - 1)
    yesterday.setUTCHours(0, 0, 0, 0)
    const dayStart = yesterday.toISOString()

    const today = new Date(yesterday)
    today.setUTCDate(today.getUTCDate() + 1)
    const dayEnd = today.toISOString()

    const [summary, topItems] = await Promise.all([
      kysely
        .selectFrom('order')
        .select([
          (eb) => eb.fn.countAll<number>().as('orderCount'),
          (eb) => eb.fn.sum<number>('totalCents').as('revenueCents'),
        ])
        .where('status', '=', 'paid')
        .where('createdAt', '>=', dayStart)
        .where('createdAt', '<', dayEnd)
        .executeTakeFirst(),
      kysely
        .selectFrom('orderItem')
        .innerJoin('order', 'order.orderId', 'orderItem.orderId')
        .innerJoin('item', 'item.itemId', 'orderItem.itemId')
        .select([
          'item.name',
          (eb) => eb.fn.sum<number>('orderItem.quantity').as('unitsSold'),
        ])
        .where('order.status', '=', 'paid')
        .where('order.createdAt', '>=', dayStart)
        .where('order.createdAt', '<', dayEnd)
        .groupBy('orderItem.itemId')
        .orderBy('unitsSold', 'desc')
        .limit(5)
        .execute(),
    ])

    return {
      date: yesterday.toISOString().split('T')[0],
      orders: Number(summary?.orderCount ?? 0),
      revenueCents: Number(summary?.revenueCents ?? 0),
      topItems: topItems.map(({ name, unitsSold }) => ({
        name,
        unitsSold: Number(unitsSold),
      })),
    }
  },
})

// @snippet start dailySalesReport
// @snippet start scheduledFunction
export const dailySalesReport = pikkuFunc<void, void>({
  expose: true,
  scopes: ['reports:read'],
  description: 'Compute and log a daily sales summary.',
  func: async ({ logger }, _input, { rpc }) => {
    const report = await rpc.invoke('readDailySales')
    logger.info({ event: 'daily_sales_report', ...report })
  },
})
// @snippet end scheduledFunction
// @snippet end dailySalesReport
