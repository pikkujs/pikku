import { InMemoryTimeSeriesService } from '@pikku/core/time-series'
import { defineServiceTests } from '../src/service-tests.js'

defineServiceTests({
  name: 'in-memory',
  services: {
    timeSeriesService: async () => new InMemoryTimeSeriesService(),
  },
})
