import { pikkuPlatformServices } from '@pikku/core/lifecycle'
import { shopAnalyticsIdentity } from './analytics/identity.js'

export const createPlatformServices = pikkuPlatformServices(() => ({
  analyticsIdentity: shopAnalyticsIdentity,
}))
