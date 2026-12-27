import { addHTTPMiddleware, wireHTTPRoutes } from '@pikku/core/http'
import { addTagMiddleware } from '@pikku/core/middleware'
import { refHTTP } from './pikku.js'

const guard = async (_services: any, _wire: any, next: () => Promise<void>) =>
  next()

export const everyRoute = addHTTPMiddleware('*', [guard])
export const movedRoutes = addHTTPMiddleware('/api/ext/*', [guard])
export const appTag = addTagMiddleware('app', [guard])

wireHTTPRoutes({
  basePath: '/api',
  tags: ['app'],
  routes: {
    shop: refHTTP('shop:shopRoutes'),
    moved: refHTTP('shop:shopRoutes', { basePath: '/ext' }),
    unknown: refHTTP('shop:noSuchRoutes'),
  },
})

wireHTTPRoutes({ routes: refHTTP('shop:shopRoutes') })
