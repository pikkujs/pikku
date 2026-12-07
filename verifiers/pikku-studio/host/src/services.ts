import { InMemoryLeaseService } from '@pikku/core/services'
import { InMemoryAttentionResultStore } from '@pikku/core/attention-func'
import { ConsoleLogger } from '@pikku/core/services'
import { pikkuConfig, pikkuServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

// A real app backs these with its database, so every worker shares them. Here
// the store is global so the verifier can reach the one a built worker uses.
const shared = globalThis as { attentionResults?: InMemoryAttentionResultStore }

export const createSingletonServices = pikkuServices(async (config) => ({
  config,
  logger: new ConsoleLogger(),
  attentionResults: (shared.attentionResults ??=
    new InMemoryAttentionResultStore()),
  leaseService: new InMemoryLeaseService(),
}))
