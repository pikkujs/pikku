import { InMemoryQueueService } from '@pikku/core/services/in-memory-queue'
import { defineQueueTraceConformance } from '../../src/index.js'

defineQueueTraceConformance(
  'in-memory',
  async () => {
    const service = new InMemoryQueueService()
    return {
      service,
      startWorkers: async () => {},
      stop: async () => {},
      publishRaw: async (queueName, payload) => {
        await service.add(queueName, payload)
      },
    }
  },
  { settleMs: 3_000 }
)
