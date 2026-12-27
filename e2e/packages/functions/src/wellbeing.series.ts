import { defineTimeSeries } from '@pikku/core/time-series'

export const wellbeing = defineTimeSeries({
  name: 'wellbeing',
  series: {
    heartRate: { value: 'number', unit: 'bpm' },
    mood: { value: 'string' },
  },
})
