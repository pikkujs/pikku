import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { defineServiceTests } from '../../src/index.js'

defineServiceTests({
  name: 'in-memory',
  services: {
    workflowCompensationQueued: async () => new InMemoryWorkflowService(),
  },
})
