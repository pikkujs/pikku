import type { Meter } from '@opentelemetry/api'

/** Synchronous instruments scoped to the current Pikku runtime. */
export type MetricsService = Pick<
  Meter,
  'createCounter' | 'createUpDownCounter' | 'createHistogram' | 'createGauge'
>
