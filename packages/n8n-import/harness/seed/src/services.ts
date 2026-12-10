import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/function'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(async (config) => ({
  config,
}))

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
