// @snippet start timeSeriesReadings
import {
  defineTimeSeries,
  type TimeSeriesService,
} from '@pikku/core/time-series'

const sales = defineTimeSeries({
  name: 'sales',
  series: {
    orderValue: { value: 'number', unit: 'cents' },
    status: { value: 'string' },
  },
})

export async function recordOrder(
  timeSeries: TimeSeriesService,
  shopId: string,
  order: { id: string; cents: number; paidAt: number }
) {
  const { orderValue } = sales.use(timeSeries, shopId)
  // A retried order with the same id is stored once.
  await orderValue.record(order.cents, { at: order.paidAt, id: order.id })
  return orderValue.aggregate({
    from: order.paidAt - 86_400_000,
    to: order.paidAt + 1,
    interval: '1h',
    aggregation: 'sum',
  })
}
// @snippet end timeSeriesReadings
