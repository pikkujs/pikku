export {
  SPAN_LIMITS,
  nowUnixNano,
  redactSpanError,
  setBoundedAttribute,
} from './tracer.js'
export {
  QUEUE_IDENTITY_SECRET_NAME,
  signQueueIdentity,
} from './wirings/queue/queue-identity.js'

import { clearMiddlewareCache } from './middleware-runner.js'
import { clearPermissionsCache } from './permissions.js'
import { clearChannelMiddlewareCache } from './channel-middleware-runner.js'

export const clearRuntimeCaches = (): void => {
  clearMiddlewareCache()
  clearPermissionsCache()
  clearChannelMiddlewareCache()
}
