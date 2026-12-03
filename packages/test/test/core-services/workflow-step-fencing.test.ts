import { defineServiceTests } from '../../src/index.js'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'

defineServiceTests({
  name: 'in-memory',
  services: {
    workflowFencing: async () => {
      const service = new InMemoryWorkflowService()
      return {
        service,
        lapseLease: async (runId, stepName) => {
          const step = await service.getStepState(runId, stepName)
          step.leaseExpiresAt = new Date(0)
        },
        forceStepStatus: async (runId, stepName, status) => {
          const step = await service.getStepState(runId, stepName)
          step.status = status as typeof step.status
        },
      }
    },
  },
})
