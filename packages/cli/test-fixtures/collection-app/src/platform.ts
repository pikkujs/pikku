import { appendFileSync, readFileSync } from 'node:fs'
import { pikkuPlatformServices } from '@pikku/core/lifecycle'
import type { ScopeService } from '@pikku/core/services'

/** Test only: each user's grants, read from a file the test rewrites. */
const grantsOf = async (userId: string): Promise<string[]> => {
  const grants = JSON.parse(readFileSync('grants.json', 'utf8'))
  return grants[userId] ?? []
}

const record = (event: unknown) =>
  appendFileSync('audit.jsonl', `${JSON.stringify(event)}\n`)

export const createPlatformServices = pikkuPlatformServices(async () => ({
  // Test only: the audit trail, in a file the test reads.
  audit: { audit: async (event) => record(event) },
  scopeService: { resolveScopes: grantsOf } as unknown as ScopeService,
}))
