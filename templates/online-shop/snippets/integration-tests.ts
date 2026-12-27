// @snippet start dispatchShopRequest
import { fetch as dispatch } from '#pikku/http'

// With the shop bootstrapped, exercise its routes in process.
export const listItems = () =>
  dispatch(new Request('https://shop.example/items'))
// @snippet end dispatchShopRequest

// @snippet start runScheduledTask
import { runScheduledTask } from '#pikku/scheduler'

export const runCleanup = () =>
  runScheduledTask({ name: 'cleanupAbandonedBaskets' })
// @snippet end runScheduledTask

// @snippet start stopSingletonServices
import { after } from 'node:test'
import { stopSingletonServices } from '#pikku/setup'

// Register teardown once for the suite that started the services.
after(async () => {
  await stopSingletonServices()
})
// @snippet end stopSingletonServices

// @snippet start timingSafeStringEqual
import { timingSafeStringEqual } from '#pikku/utils'

export const matchesToken = (presented: string, expected: string) =>
  timingSafeStringEqual(presented, expected)
// @snippet end timingSafeStringEqual
