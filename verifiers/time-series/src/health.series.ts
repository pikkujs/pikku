import { defineTimeSeries } from '@pikku/core/time-series'

export const health = defineTimeSeries({
  name: 'health',
  series: {
    heartRate: { value: 'number', unit: 'bpm' },
    mood: { value: 'string' },
  },
})
