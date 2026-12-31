import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  TraceFlags,
  type Tracer as SDKTracer,
  type Span as SDKSpan,
  type HrTime,
} from '@opentelemetry/api'
import { hrTime as now } from '@opentelemetry/core'
import {
  TracerProvider,
  type TracerProviderOptions,
  type IdGenerator,
} from '@opentelemetry/sdk-trace'
import {
  NOOP_TRACER,
  type Span,
  type SpanAttributeValue,
  type TraceContext,
  type Tracer,
} from '@pikku/core/trace'
import {
  type ContextStorage,
  SPAN_LIMITS,
  AttributeTypes,
  redactSpanError,
  setBoundedAttribute,
} from '@pikku/core/otlp'

export const spanContext = (traceId: string, spanId: string) =>
  trace.setSpanContext(ROOT_CONTEXT, {
    traceId,
    spanId,
    traceFlags: TraceFlags.SAMPLED,
  })

const kinds = {
  internal: SpanKind.INTERNAL,
  server: SpanKind.SERVER,
  client: SpanKind.CLIENT,
  producer: SpanKind.PRODUCER,
  consumer: SpanKind.CONSUMER,
}

/** The wire has already propagated these IDs. Only the private provider's synchronous startSpan reads them. */
class WireIds implements IdGenerator {
  private current!: TraceContext
  generateSpanId() {
    return this.current.spanId
  }
  generateTraceId() {
    return this.current.traceId
  }

  withIds<T>(context: TraceContext, start: () => T): T {
    const previous = this.current
    this.current = context
    try {
      return start()
    } finally {
      this.current = previous
    }
  }
}

const hrTime = (ns: bigint): HrTime => [
  Number(ns / 1000000000n),
  Number(ns % 1000000000n),
]

/** Session middleware can replace an identity. Commit those fields only once the final identity is known. */
const identityKeys = [
  'pikku.user.id',
  'pikku.org.id',
  'pikku.user.virtual',
  'pikku.impersonator.id',
  'pikku.impersonated',
]

export class HttpOutcomes {
  private sequence: number | undefined = 0
  private lastCompletion = 0
  private producer?: string

  constructor(private readonly bootId?: string) {}

  skipped() {
    this.sequence = undefined
  }

  complete(span: SDKSpan, completed: HrTime) {
    const end = completed[0] * 1000 + Math.floor(completed[1] / 1000000)
    if (
      end < this.lastCompletion ||
      this.sequence === Number.MAX_SAFE_INTEGER
    ) {
      if (this.bootId) this.skipped()
      else if (this.sequence !== undefined) {
        this.producer = undefined
        this.sequence = 0
      }
    }
    this.lastCompletion = end
    this.producer ??= this.bootId ?? crypto.randomUUID()
    span.setAttribute('pikku.outcome.producer', this.producer)
    if (this.sequence !== undefined)
      span.setAttribute('pikku.outcome.sequence', ++this.sequence)
  }
}

export class PikkuTracer implements Tracer {
  private readonly types = new AttributeTypes()
  private readonly attributes = new WeakMap<
    TraceContext,
    Record<string, SpanAttributeValue>
  >()

  constructor(
    private readonly sdk: SDKTracer,
    private readonly ids: WireIds,
    private readonly storage?: ContextStorage,
    private readonly outcomes?: HttpOutcomes
  ) {}

  onSkippedHttpRoot() {
    this.outcomes?.skipped()
  }

  attributesOf(context: TraceContext) {
    return this.attributes.get(context)
  }

  startSpan(
    name: string,
    context: TraceContext,
    options: NonNullable<Parameters<Tracer['startSpan']>[2]> = {}
  ): Span {
    if (!context.sampled) return NOOP_TRACER.startSpan(name, context)
    const attributes: Record<string, SpanAttributeValue> = {}
    for (const [key, value] of Object.entries(options.attributes ?? {})) {
      setBoundedAttribute(attributes, key, value)
    }
    this.attributes.set(context, attributes)
    const initial = this.types.coerce(attributes)
    for (const key of identityKeys) delete initial[key]
    const parent = context.parentSpanId
      ? spanContext(context.traceId, context.parentSpanId)
      : ROOT_CONTEXT
    const span = this.ids.withIds(context, () =>
      this.sdk.startSpan(
        name,
        {
          attributes: initial,
          kind: kinds[options.kind ?? 'internal'],
          startTime:
            options.startTimeUnixNano === undefined
              ? undefined
              : hrTime(options.startTimeUnixNano),
        },
        parent
      )
    )
    return {
      context,
      setAttribute: (key, value) => {
        if (span.isRecording()) setBoundedAttribute(attributes, key, value)
      },
      removeAttribute: (key) => {
        if (span.isRecording()) delete attributes[key]
      },
      addEvent: (name, attributes) => {
        if (!span.isRecording()) return
        const event = this.types.events([{ name, attributes }])[0]
        if (event) span.addEvent(event.name, event.attributes)
      },
      end: (status) => {
        if (!span.isRecording()) return
        span.setAttributes(this.types.coerce(attributes))
        if (status?.code === 'error') {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: redactSpanError(status.error).message,
          })
        } else if (status?.code === 'ok')
          span.setStatus({ code: SpanStatusCode.OK })
        const completed = now()
        if (
          attributes['pikku.wire.type'] === 'http' &&
          attributes['pikku.trace.root'] === true &&
          !context.parentSpanId &&
          attributes['pikku.trace.unrecorded_parent_span_id'] === undefined
        )
          this.outcomes?.complete(span, completed)
        span.end(completed)
      },
    }
  }

  runInSpan<T>(span: Span, fn: () => T): T {
    return this.storage ? this.storage.run(span.context, fn) : fn()
  }

  currentContext() {
    return this.storage?.get()
  }
}

export function createTraceProvider(
  options: Omit<TracerProviderOptions, 'idGenerator'>,
  storage?: ContextStorage,
  outcomes?: HttpOutcomes
) {
  const ids = new WireIds()
  const provider = new TracerProvider({
    spanLimits: {
      attributeCountLimit: SPAN_LIMITS.attributes,
      attributeValueLengthLimit: SPAN_LIMITS.stringLength,
      eventCountLimit: SPAN_LIMITS.events,
    },
    ...options,
    idGenerator: ids,
  })
  const tracer = new PikkuTracer(
    provider.getTracer('@pikku/core'),
    ids,
    storage,
    outcomes
  )
  return { provider, tracer }
}
