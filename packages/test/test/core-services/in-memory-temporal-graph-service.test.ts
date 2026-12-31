import { InMemoryGraphService } from '@pikku/core/graph'
import { defineServiceTests } from '../../src/index.js'

defineServiceTests({
  name: 'in-memory',
  services: {
    temporalGraphService: async (now) => new InMemoryGraphService({ now }),
  },
})
