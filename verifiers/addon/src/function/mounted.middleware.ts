import { addHTTPMiddleware } from '@pikku/core/http'
import { ForbiddenError } from '@pikku/core/errors'

/** The app's own gate on routes it mounts from the addon with refHTTP. */
export const mountedGate = addHTTPMiddleware('/api/ext/*', [
  async (_services: any, { http }: any, next: () => Promise<void>) => {
    if (http?.request?.header('x-blocked')) throw new ForbiddenError()
    await next()
  },
])
