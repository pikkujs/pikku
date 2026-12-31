import type { RateLimitRefusals } from '@pikku/core/services'
import { pikkuFunc } from '#pikku/addon/function'

export const getRateLimitRefusals = pikkuFunc<
  { since: number },
  { kept: boolean; since: number; refusals: RateLimitRefusals[] }
>({
  title: 'Get Rate Limit Refusals',
  description:
    'How many calls each route or tool refused for being over its rate limit, per hour since `since` (ms since 1970), for up to 31 days. Never says who called. The returned `since` is later than the one asked for when the store began counting after it, as an in-memory one does at each start. `kept` is false when the app has no rate limit service, or one that does not total refusals.',
  tags: ['admin:runtime'],
  expose: true,
  readonly: true,
  scopes: ['admin:rateLimits:read'],
  func: async ({ rateLimitService }, { since }) => {
    if (!rateLimitService?.refusals) return { kept: false, since, refusals: [] }
    return {
      kept: true,
      since: Math.max(since, rateLimitService.refusalsSince ?? since),
      refusals: await rateLimitService.refusals({ since }),
    }
  },
})
