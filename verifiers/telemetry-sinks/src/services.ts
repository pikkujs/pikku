import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import type { AnalyticsEventSink, AnalyticsRecord } from '@pikku/core/analytics'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const conversions: AnalyticsRecord[] = []

const conversionSink: AnalyticsEventSink = {
  write: async (batch) => void conversions.push(...batch),
}

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices): Promise<RequiredSingletonServices> => {
    const { variables, secrets, logger, schema } = existingServices

    existingServices!.analyticsSinks!.add(conversionSink, {
      checkout_completed: true,
    })

    return {
      ...existingServices,
      config,
      secrets,
      logger,
      variables,
      schema,
    } as RequiredSingletonServices
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
