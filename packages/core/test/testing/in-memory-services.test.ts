import { InMemoryWorkflowService } from '../../src/wirings/workflow/in-memory-workflow-service.js'
import { defineServiceTests } from '../../src/testing/service-tests.js'

defineServiceTests({
  name: 'in-memory',
  services: {
    workflowCompensationQueued: async () => new InMemoryWorkflowService(),
  },
})
