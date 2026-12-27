import { addHTTPMiddleware } from '@pikku/core/http'
import { ForbiddenError } from '@pikku/core/errors'

/**
 * The app's own middleware on routes it mounts from the addon with refHTTP: a
 * session for whoever `x-user` names, and a refusal for `x-blocked`. Kept out
 * of the assert files, which the generated bootstrap would then import back.
 */
export const mountedRoutes = addHTTPMiddleware('/api/ext/*', [
  async (
    _services: any,
    { http, setSession }: any,
    next: () => Promise<void>
  ) => {
    if (http?.request?.header('x-blocked')) throw new ForbiddenError()
    const userId = http?.request?.header('x-user')
    if (userId) await setSession({ userId })
    await next()
  },
])
