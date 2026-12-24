import {
  WorkflowAsyncException,
  WorkflowSuspendedException,
} from '../errors/workflow-control.js'
import { getErrorResponse } from '../errors/error-handler.js'
import type { Logger } from '../services/logger.js'
import type { PikkuWire, PikkuWiringTypes } from '../types/core.types.js'
import { disableTracer, isTracerDisabled } from '../boundary-span.js'
import { workflowStepOfTrace } from '../workflow-step-mark.js'
import {
  nowUnixNano,
  redactSpanError,
  type Span,
  type SpanAttributeValue,
  type SpanKind,
  type Tracer,
} from '../tracer.js'

const KINDS: Partial<Record<PikkuWiringTypes, SpanKind>> = {
  http: 'server',
  channel: 'server',
  mcp: 'server',
  cli: 'server',
  messaging: 'server',
  queue: 'consumer',
  scheduler: 'consumer',
  workflow: 'consumer',
  trigger: 'consumer',
  agent: 'internal',
}

export type FunctionSpan = {
  span: Span
  wireType: PikkuWiringTypes
  tracer: Tracer
  logger: Logger
  wire: PikkuWire
  /** What was already written from the session, so a re-stamp writes only what changed. */
  stamped: Record<string, SpanAttributeValue>
}

/** `pikku.impersonated` (true) and `pikku.impersonator.id` only when the session carries `impersonated`; a normal session carries neither. */
const setImpersonation = (
  wire: PikkuWire,
  attributes: Record<string, SpanAttributeValue>
) => {
  try {
    const by = wire.session?.impersonated?.by
    if (typeof by === 'string' && by) {
      attributes['pikku.impersonated'] = true
      attributes['pikku.impersonator.id'] = by
    }
  } catch {}
}

const readIdentity = (
  wire: PikkuWire,
  attributes: Record<string, SpanAttributeValue>
) => {
  const set = (key: string, read: () => unknown) => {
    try {
      const value = read()
      if (typeof value === 'string') attributes[key] = value
    } catch {}
  }
  set('pikku.user.id', () => readUserId(wire))
  set('pikku.org.id', () => wire.session?.orgId)
  try {
    if (wire.session?.virtualUser === true)
      attributes['pikku.user.virtual'] = true
  } catch {}
  setImpersonation(wire, attributes)
}

const identityAttributes = (
  wire: PikkuWire
): Record<string, SpanAttributeValue> => {
  const attributes: Record<string, SpanAttributeValue> = {}
  readIdentity(wire, attributes)
  return attributes
}

/**
 * Opens the span of one invocation. Returns undefined when nothing is recorded:
 * no tracer, an unsampled trace, a tracer nothing is listening to, a tracer already disabled, or a tracer that
 * threw while opening. Never throws.
 */
export const openFunctionSpan = (
  tracer: Tracer | undefined,
  logger: Logger,
  wire: PikkuWire,
  wireType: PikkuWiringTypes,
  attributes: Record<string, SpanAttributeValue>,
  name?: string
): FunctionSpan | undefined => {
  const trace = wire.trace
  if (
    !tracer ||
    !trace?.sampled ||
    tracer.active === false ||
    isTracerDisabled(tracer)
  ) {
    if (
      wireType === 'http' &&
      attributes['pikku.trace.root'] === true &&
      tracer
    ) {
      try {
        tracer.onSkippedHttpRoot?.()
      } catch (error) {
        disableTracer(tracer, logger, error)
      }
    }
    return undefined
  }
  try {
    const stamped = identityAttributes(wire)
    // The live feed classifies a hop when its start arrives. A later update
    // cannot tell it that this RPC belongs to a workflow.
    const step = workflowStepOfTrace(trace)
    const startAttributes = { ...stamped, ...attributes }
    if (step) {
      startAttributes['pikku.workflow.run_id'] = step.runId
      startAttributes['pikku.workflow.step'] = step.stepId
      if (step.workflowName)
        startAttributes['pikku.workflow.name'] = step.workflowName
    }
    const span = tracer.startSpan(name ?? wire.functionId ?? '', trace, {
      // A workflow step is a hop of a run, not a nested call: it consumes work.
      kind: step ? 'consumer' : (KINDS[wireType] ?? 'internal'),
      attributes: startAttributes,
      startTimeUnixNano: nowUnixNano(),
    })
    return { span, wireType, tracer, logger, wire, stamped }
  } catch (error) {
    disableTracer(tracer, logger, error)
    return undefined
  }
}

/**
 * The facts only known once the invocation is over, from the allow-list. Each
 * read is guarded on its own: one throwing accessor costs that attribute, not
 * the span.
 */
const endAttributes = (
  wire: PikkuWire,
  wireType: PikkuWiringTypes,
  durationMs: number | undefined,
  failure: { error: unknown } | undefined
): Record<string, SpanAttributeValue> => {
  const attributes: Record<string, SpanAttributeValue> = {}
  const set = (key: string, read: () => unknown) => {
    try {
      const value = read()
      if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
      ) {
        attributes[key] = value
      }
    } catch {
      // This attribute is lost; the span is not.
    }
  }
  set('pikku.function.duration_ms', () => durationMs)
  set('pikku.user.id', () => readUserId(wire))
  set('pikku.org.id', () => wire.session?.orgId)
  // A nested call runs on a copy of its caller's wire, so a transport's fields
  // are only this span's own when this invocation arrived by that transport.
  if (wireType === 'http' && wire.http) {
    const http = wire.http
    set('http.request.method', () => http.request?.method())
    set('http.route', () => wire.wireId)
    // The error response is written after the runner returns, so a failure's
    // status is what the HTTP layer is about to write, not what is on the
    // response yet.
    set('http.response.status_code', () =>
      failure
        ? (getErrorResponse(failure.error as Error)?.status ?? 500)
        : http.response?.statusCode
    )
  }
  if (wireType === 'queue' && wire.queue) {
    const queue = wire.queue
    set('pikku.queue.name', () => queue.queueName)
    set('pikku.queue.job_id', () => queue.jobId)
  }
  if (wireType === 'scheduler') {
    set('pikku.scheduler.task', () => wire.scheduledTask?.name)
  }
  if (wireType === 'workflow') {
    set('pikku.workflow.name', () => wire.workflow?.name)
    set('pikku.workflow.run_id', () => wire.workflow?.runId)
    set('pikku.workflow.step', () => wire.workflowStep?.stepId)
  }
  if (wireType === 'channel') {
    set('pikku.channel.id', () => wire.channel?.channelId)
  }
  if (wireType === 'mcp') set('pikku.mcp.tool', () => wire.wireId)
  return attributes
}

const readUserId = (wire: PikkuWire): string | undefined => {
  const id = (wire as { pikkuUserId?: unknown }).pikkuUserId
  return typeof id === 'string' ? id : undefined
}

/**
 * Writes the identity the session carries onto the span now. A session a
 * middleware establishes after the span opened is not in its start attributes;
 * the runner calls this just before the function body, so a log line written in
 * the body (which inherits the span's attributes) carries it, not only the span
 * once it ends. Writes what is new or changed and removes what the session no longer carries.
 * Never throws.
 */
export const recordFunctionSpanIdentity = (open: FunctionSpan) => {
  const { span, tracer, logger, wire } = open
  if (isTracerDisabled(tracer)) return
  try {
    const now = identityAttributes(wire)
    for (const [key, value] of Object.entries(now)) {
      if (open.stamped[key] === value) continue
      span.setAttribute(key, value)
      open.stamped[key] = value
    }
    // The span reflects the session the body runs under: an identity the
    // session no longer carries (a nested call whose middleware swapped it) goes.
    for (const key of Object.keys(open.stamped)) {
      if (key in now) continue
      span.removeAttribute?.(key)
      delete open.stamped[key]
    }
  } catch (error) {
    disableTracer(tracer, logger, error)
  }
}

/**
 * Closes the span with the invocation's outcome. Never throws and never alters
 * the error the caller is about to rethrow.
 */
export const endFunctionSpan = (
  open: FunctionSpan,
  durationMs: number | undefined,
  failure?: { error: unknown }
) => {
  const { span, wireType, tracer, logger, wire } = open
  if (isTracerDisabled(tracer)) return
  // Yielding a durable tick for a timer or approval is a normal return to
  // the orchestrator. Keep propagating the signal, but don't report a fault.
  if (
    wireType === 'workflow' &&
    (failure?.error instanceof WorkflowAsyncException ||
      failure?.error instanceof WorkflowSuspendedException)
  ) {
    failure = undefined
  }
  // Gathering is guarded per read; only the tracer's own calls can disable it.
  const attributes = endAttributes(wire, wireType, durationMs, failure)
  try {
    for (const [key, value] of Object.entries(attributes)) {
      span.setAttribute(key, value)
    }
    if (failure) {
      const { type, text } = redactSpanError(failure.error)
      span.addEvent('exception', {
        'exception.type': type,
        'exception.message': text,
      })
      span.end({ code: 'error', error: failure.error })
    } else {
      span.end({ code: 'ok' })
    }
  } catch (error) {
    disableTracer(tracer, logger, error)
  }
}

/**
 * Runs `fn` inside the span when the tracer can scope it (`runInSpan`), else
 * just runs it. `fn` runs exactly once and its result or error is what the
 * caller sees, whatever the tracer does; a tracer that throws, or returns
 * without running `fn`, is disabled.
 */
export const runInFunctionSpan = <T>(
  open: FunctionSpan | undefined,
  fn: () => Promise<T>
): Promise<T> => {
  if (!open?.tracer.runInSpan || isTracerDisabled(open.tracer)) return fn()
  let started = false
  let outcome: Promise<T> | undefined
  // Whoever calls first starts fn; any later call gets the same promise. A
  // synchronous throw becomes a rejection, like an async function's.
  const once = (): Promise<T> => {
    if (!started) {
      started = true
      try {
        outcome = fn()
      } catch (error) {
        outcome = Promise.reject(error)
      }
    }
    return outcome as Promise<T>
  }
  try {
    const result = open.tracer.runInSpan(open.span, once)
    // Whatever the tracer returns, a failure of its own is swallowed: it is
    // disabled, and the function's outcome is the only thing the caller sees.
    Promise.resolve(result).catch((error) => {
      // The function's own rejection passing through is not the tracer's fault.
      if (!outcome) return disableTracer(open.tracer, open.logger, error)
      Promise.resolve(outcome).then(
        () => disableTracer(open.tracer, open.logger, error),
        (own) => {
          if (own !== error) disableTracer(open.tracer, open.logger, error)
        }
      )
    })
    if (!started) {
      disableTracer(
        open.tracer,
        open.logger,
        new Error('runInSpan returned without running the function')
      )
    }
    return once()
  } catch (error) {
    disableTracer(open.tracer, open.logger, error)
    return once()
  }
}
