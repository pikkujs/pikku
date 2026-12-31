import { addGlobalMiddleware } from '@pikku/core/middleware'

/**
 * A session for whoever `x-user` names. Kept out of `contracts.assert.ts`: the
 * generated bootstrap imports every file that registers middleware, and that
 * file imports the bootstrap.
 */
export const namedUser = addGlobalMiddleware([
  async (
    _services: any,
    { http, setSession }: any,
    next: () => Promise<void>
  ) => {
    const userId = http?.request?.header('x-user')
    if (userId) await setSession({ userId })
    await next()
  },
])
