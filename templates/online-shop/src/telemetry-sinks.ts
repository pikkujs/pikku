import {
  assertAnalyticsSinksDeclared,
  getDeclaredAnalyticsEvents,
  type AnalyticsEventSink,
  type AnalyticsSinkRegistry,
} from '@pikku/core/analytics'
import { createOtlpLive } from '@pikku/core/otlp/runs'

export const registerTelemetrySinks = (
  analyticsSinks: AnalyticsSinkRegistry
) => {
  // @snippet start registerAnalyticsSink
  const conversions: AnalyticsEventSink = {
    write: async (events) => console.debug('conversions', events.length),
  }
  // Only the events named in the map reach this sink; any other is dropped.
  analyticsSinks.add(conversions, { checkout_completed: true })
  // @snippet end registerAnalyticsSink

  // @snippet start declaredAnalyticsEvents
  const warehouse: AnalyticsEventSink = {
    write: async (events) => console.debug('warehouse', events.length),
  }
  // Every event the app declares, as the generated bootstrap registered them.
  analyticsSinks.add(
    warehouse,
    Object.fromEntries(getDeclaredAnalyticsEvents().map((name) => [name, true]))
  )
  // Refuses to start when a sink is registered but no event is declared.
  assertAnalyticsSinksDeclared(analyticsSinks)
  // @snippet end declaredAnalyticsEvents
}

export const observeRuns = () => {
  // @snippet start stitchRuns
  const feed = createOtlpLive({
    serviceName: 'online-shop',
    publish: (_topic, { events }) => {
      for (const event of events) console.debug(event.seq, event.type)
    },
  })
  // @snippet end stitchRuns
  return feed
}
