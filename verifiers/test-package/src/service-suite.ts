import { defineServiceTests } from '@pikku/test'
import {
  InMemoryLeaseService,
  InMemoryRateLimitService,
} from '@pikku/core/services'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'

defineServiceTests({
  name: 'core in-memory services',
  services: {
    leaseService: async () => new InMemoryLeaseService(),
    rateLimitService: async () => new InMemoryRateLimitService(),
    workflowCompensationQueued: async () => new InMemoryWorkflowService(),
  },
})
