import { pikkuAddonServices } from '#pikku/addon/setup'

// Forwards nothing of the app's, which the time series must not depend on.
export const createSingletonServices = pikkuAddonServices(async () => ({}))
