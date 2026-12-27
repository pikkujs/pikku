import { defineTimeSeries } from '@pikku/core/time-series'

export const vitals = defineTimeSeries({
  name: 'vitals',
  series: { pulse: { value: 'number', unit: 'bpm' } },
})
