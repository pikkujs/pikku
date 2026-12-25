import type { TraceContext } from '../trace.js'
export { isLoopbackHost, parseOtlpEndpoint } from './loopback.js'
export { AttributeTypes } from './attribute-types.js'
export { SPAN_LIMITS, redactSpanError, setBoundedAttribute } from '../tracer.js'

/**
 * Where the current trace context lives while a span's work runs. Core does not
 * import `node:async_hooks`: a runtime that has `AsyncLocalStorage` hands one in
 * through this shape, and an edge runtime hands in nothing.
 */
export interface ContextStorage {
  run<T>(context: TraceContext, fn: () => T): T
  get(): TraceContext | undefined
}

/**
 * Shapes an `AsyncLocalStorage<TraceContext>` as the {@link ContextStorage} the
 * tracer takes, so core never imports `node:async_hooks` itself:
 * `asContextStorage(new AsyncLocalStorage())`.
 */
export const asContextStorage = (storage: {
  run<T>(context: TraceContext, fn: () => T): T
  getStore(): TraceContext | undefined
}): ContextStorage => ({
  run: (context, fn) => storage.run(context, fn),
  get: () => storage.getStore(),
})
