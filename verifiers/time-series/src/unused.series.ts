import { defineTimeSeries } from '@pikku/core/time-series'

export const unused = defineTimeSeries({
  name: 'unused',
  series: { nothing: { value: 'number' } },
})
