import type { CoreUserSession, PikkuWire } from '../types/core.types.js'
import type { Logger } from '../services/logger.js'
import type {
  AnalyticsClientContext,
  AnalyticsEventBase,
  AnalyticsEventInput,
  AnalyticsIdentityResolver,
  AnalyticsLog,
  AnalyticsRecord,
  AnalyticsService,
} from './analytics.types.js'

/** Removes the discriminator, so `props` is free of the series key. */
export const flattenAnalyticsEvent = (
  event: AnalyticsEventBase,
  at?: number
): AnalyticsEventInput => {
  const { name, ...props } = event
  return { name, props, ...(at === undefined ? {} : { at }) }
}

class InvocationAnalyticsLog implements AnalyticsLog {
  private readonly buffer: AnalyticsRecord[] = []
  private closed = false

  constructor(
    private readonly service: AnalyticsService,
    private readonly wire: PikkuWire<any, any, any, CoreUserSession>,
    private readonly logger?: Logger,
    private readonly resolveIdentity?: AnalyticsIdentityResolver
  ) {}

  async record(
    event: AnalyticsEventBase,
    client?: AnalyticsClientContext
  ): Promise<void> {
    if (this.closed) return
    this.buffer.push(this.resolveEvent(event, client))
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return

    const batch = this.buffer.splice(0, this.buffer.length)
    try {
      await this.service.write(batch)
    } catch (error) {
      const logger = this.wire.logger ?? this.logger
      logger?.warn?.('analytics flush failed', error)
    }
  }

  async close(): Promise<void> {
    this.closed = true
    await this.flush()
  }

  private resolveEvent(
    event: AnalyticsEventBase,
    client?: AnalyticsClientContext
  ): AnalyticsRecord {
    const session = this.wire.session as CoreUserSession | undefined
    const { name, props } = flattenAnalyticsEvent(event)
    const resolved = this.resolveIdentity?.(this.wire)
    return {
      name,
      props,
      occurredAt: new Date().toISOString(),
      ...(client?.at === undefined ? {} : { at: client.at }),
      userIdentity: {
        userId: session?.userId ?? null,
        orgId: session?.orgId,
        pikkuUserId: this.wire.pikkuUserId,
        ...resolved,
      },
      traceId: this.wire.traceId,
      functionId: this.wire.functionId,
      wireType: this.wire.wireType,
      source: client === undefined ? 'server' : 'client',
    }
  }
}

/**
 * Creates the per-invocation `analytics` log handed to a function.
 *
 * Events are buffered and written to `service` in one batch on `flush()`/`close()`.
 * Identity is stamped from the wire's session (never from the event payload), merged
 * with whatever `resolveIdentity` returns. A failed write is logged as a warning and
 * dropped, so analytics can never fail the request.
 *
 * @param service - The sink the batch is written to.
 * @param wire - The invocation's wire; supplies session, trace and function ids.
 * @param logger - Fallback logger when the wire carries none.
 * @param resolveIdentity - Adds browser-originated ids and consent to each record.
 * @internal
 */
export const createInvocationAnalytics = (
  service: AnalyticsService,
  wire: PikkuWire<any, any, any, CoreUserSession>,
  logger?: Logger,
  resolveIdentity?: AnalyticsIdentityResolver
): AnalyticsLog =>
  new InvocationAnalyticsLog(service, wire, logger, resolveIdentity)
