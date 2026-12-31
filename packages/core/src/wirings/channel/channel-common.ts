import type { CorePikkuChannelMiddleware } from './channel.types.js'
import type {
  CoreSingletonServices,
  PikkuRawWire,
  PikkuWire,
} from '../../types/core.types.js'
import type {
  CorePikkuMiddleware,
  MiddlewareMetadata,
} from '../../middleware/middleware.types.js'
import type { CoreChannel, ChannelMessageMeta } from './channel.types.js'
import { combineMiddleware, runMiddleware } from '../../middleware-runner.js'
import { runPikkuFunc } from '../../function/function-runner.js'
import {
  type PikkuSessionService,
  createMiddlewareSessionWireProps,
} from '../../services/user-session-service.js'
import {
  combineChannelMiddleware,
  wrapChannelWithMiddleware,
} from '../../channel-middleware-runner.js'
import { childTraceWire, type TraceContext } from '../../trace.js'
import { pikkuState } from '../../pikku-state.js'
import type { PikkuHTTP } from '../http/http.types.js'
import { ForbiddenError } from '../../errors/errors.js'

/** Run HTTP upgrade middleware once, before registering the connection. */
export const runUpgradeMiddleware = async (
  services: CoreSingletonServices,
  http: PikkuHTTP,
  userSession: PikkuSessionService<any>,
  bubbleErrors: boolean
): Promise<boolean> => {
  const groups = pikkuState(null, 'middleware', 'httpGroup')
  const middleware = combineMiddleware('channel', 'upgrade', {
    wireInheritedMiddleware: groups['*']
      ? [{ type: 'http', route: '*' }]
      : undefined,
  })
  if (!middleware.length) return true
  const proceed = await runMiddleware(
    services,
    {
      http,
      ...createMiddlewareSessionWireProps(userSession),
    } as unknown as PikkuWire,
    middleware,
    async () => true
  )
  if (proceed === true) return true
  // Providers such as Cloudflare use an exception to reject the socket.
  if (bubbleErrors)
    throw new ForbiddenError('Channel upgrade stopped by middleware')
  if (http.response && http.response.statusCode < 300) http.response.status(403)
  return false
}

/**
 * The connection's wire services were built once at open, with no `audit` on
 * the wire, so an audited function's database writes would go unrecorded (or
 * under no function). An audited function is given none, and the runner builds
 * its own for that call; every other function keeps the connection's.
 */
export const reusableWireServices = (
  pikkuFuncId: string,
  packageName: string | null | undefined,
  wireServices: Record<string, unknown> | undefined
): Record<string, unknown> | undefined =>
  pikkuState(packageName ?? null, 'function', 'meta')[pikkuFuncId]?.audit
    ? undefined
    : wireServices

export const runChannelLifecycleWithMiddleware = async ({
  channelConfig,
  meta,
  lifecycleConfig,
  lifecycleType,
  services,
  channel,
  data,
  channelMiddlewareMeta,
  userSession,
  wireServices,
  trace,
}: {
  channelConfig: CoreChannel<unknown, any>
  meta: ChannelMessageMeta
  lifecycleConfig: any
  lifecycleType: 'connect' | 'disconnect'
  services: CoreSingletonServices
  channel: any
  data?: unknown
  channelMiddlewareMeta?: MiddlewareMetadata[]
  /** The connection's trace; the lifecycle hook is a span in it. */
  trace?: TraceContext
  /**
   * Established while the socket was upgrading, so `onConnect` can tell who
   * just connected.
   */
  userSession?: PikkuSessionService<any>
  /** The connection's wire services, reused rather than rebuilt per call. */
  wireServices?: Record<string, unknown>
}): Promise<unknown> => {
  const lifecycleMiddleware =
    typeof lifecycleConfig === 'object' && 'middleware' in lifecycleConfig
      ? (lifecycleConfig.middleware as CorePikkuMiddleware[]) || []
      : []

  const allMiddleware = combineMiddleware(
    'channel',
    `${channelConfig.name}:${lifecycleType}`,
    {
      wireInheritedMiddleware: meta.middleware,
      wireMiddleware: lifecycleMiddleware,
    }
  )

  const allChannelMiddleware = combineChannelMiddleware(
    'channel',
    `${channelConfig.name}:${lifecycleType}:cm`,
    {
      wireInheritedChannelMiddleware: channelMiddlewareMeta,
      // knowledge: questions/channel-middleware-accepts-bare-factories-that-nothing-resolves.md
      wireChannelMiddleware:
        channelConfig.channelMiddleware as CorePikkuChannelMiddleware[],
    }
  )

  let wire: PikkuRawWire = {
    channel,
    ...childTraceWire(trace),
    ...(userSession ? createMiddlewareSessionWireProps(userSession) : {}),
  }
  if (allChannelMiddleware.length > 0) {
    wire = wrapChannelWithMiddleware(wire, services, allChannelMiddleware)
  }

  const runLifecycle = async () => {
    return await runPikkuFunc('channel', channelConfig.name, meta.pikkuFuncId, {
      singletonServices: services,
      wireServices: reusableWireServices(
        meta.pikkuFuncId,
        meta.packageName,
        wireServices
      ),
      data: () => data,
      wire,
      sessionService: userSession,
      tags: meta.tags ?? [],
      packageName: meta.packageName ?? null,
    })
  }

  if (allMiddleware.length > 0) {
    return await runMiddleware(
      services,
      wire as unknown as PikkuWire,
      allMiddleware,
      runLifecycle
    )
  } else {
    return await runLifecycle()
  }
}
