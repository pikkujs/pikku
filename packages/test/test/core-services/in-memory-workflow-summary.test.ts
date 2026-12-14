import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { defineServiceTests } from '../../src/index.js'

defineServiceTests({
  name: 'in-memory',
  services: {
    workflowSummary: async () => {
      const service = new InMemoryWorkflowService()
      return {
        workflowService: service,
        runService: service,
        backdate: async (runId, createdAt, updatedAt) => {
          const run = await service.getRun(runId)
          if (!run) throw new Error(`no run ${runId}`)
          run.createdAt = createdAt
          if (updatedAt) run.updatedAt = updatedAt
        },
      }
    },
  },
})
