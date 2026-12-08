import type {
  CoreUserSession,
  PikkuWire,
  PikkuWiringTypes,
} from '../types/core.types.js'
import type { Logger } from './logger.js'
import type { Safe } from '../classification/secret-value.js'

/**
 * `best-effort` buffers events and writes them when the invocation closes,
 * logging (not throwing) on failure; `transactional` writes each event before
 * `write` resolves, so a failed write fails the function.
 */
export type AuditDurability = 'best-effort' | 'transactional'
export type AuditOutcome = 'success' | 'failed' | 'denied'
export type AuditSource = 'auto' | 'explicit'

/**
 * A function's `audit` setting: `true` for best-effort auditing, or an object
 * choosing the durability.
 */
export type AuditConfig =
  | boolean
  | {
      durability?: AuditDurability
    }

/** An {@link AuditConfig} with its defaults filled in. */
export type ResolvedAuditConfig = {
  durability: AuditDurability
}

/**
 * Who an event happened under.
 *
 * A user, not an "virtualUser": in pikku a virtual user is a synthetic person a scenario
 * drives, flagged `virtualUser` on the user row, and the overwhelming majority of
 * audited events are caused by ordinary customers. Naming this `virtualUser` made the
 * synthetic case unsayable — `virtualUser.virtualUser === true` — and implied every
 * recorded action was a test.
 *
 * `pikkuUserId` is the identity pikku resolves for every wire, so it is the one
 * field a signed-out caller still leaves behind.
 */
export type AuditUserIdentity = {
  userId?: string
  orgId?: string
  pikkuUserId?: string
}

/**
 * One entry in the audit trail. The invocation fields (`functionId`,
 * `wireType`, `traceId`, `userIdentity`) are filled in from the wire when an
 * event is written through an {@link AuditLog}.
 */
export type AuditEvent = {
  eventId?: string
  type: string
  source: AuditSource
  outcome?: AuditOutcome
  occurredAt: string
  functionId?: string
  wireType?: PikkuWiringTypes
  wireId?: string
  traceId?: string
  transactionId?: string | null
  queryId?: string | null
  userIdentity?: AuditUserIdentity
  input?: unknown
  metadata?: Record<string, unknown>
}

/** Events flushed together at the end of a best-effort invocation. */
export type AuditEventBatch = AuditEvent[]

/**
 * A page of the trail, newest first, narrowed by the filters a reader picked.
 *
 * Every field is a conjunction, and an empty array is not a filter — it is
 * "match nothing", which would otherwise read as "match everything" and quietly
 * widen a scoped query.
 */
export type AuditQuery = {
  /** Restrict to these users. */
  userIds?: string[]
  /** Restrict to these `AuditEvent['type']` values. */
  types?: string[]
  /** Restrict to one organisation. */
  orgId?: string
  /** Inclusive lower bound on `occurredAt` (ISO 8601). */
  from?: string
  /** Exclusive upper bound on `occurredAt` (ISO 8601). */
  to?: string
  limit?: number
  offset?: number
}

/**
 * The distinct values present in the trail, for populating filter controls.
 *
 * Computed over the whole trail rather than the current page — a filter list
 * that only offered what the current page happens to show could never be used
 * to reach anything else.
 */
export type AuditFacets = {
  userIds: string[]
  types: string[]
}

/** One page of audit events returned by {@link AuditService.query}. */
export type AuditQueryResult = {
  events: AuditEvent[]
  /** Offset of the next page, or `null` at the end. */
  nextCursor: number | null
  /** Present only when the caller asked for it — it costs two extra scans. */
  facets?: AuditFacets
}

/**
 * The outcome of {@link AuditService.verify}: whether the stored trail still
 * matches what was written.
 */
export type AuditVerifyResult = {
  /** True only when every checked event verified. */
  intact: boolean
  /** How many events were checked. */
  checked: number
  /** The first event that failed verification, when one did. */
  firstBadId?: string
}

/**
 * The durable sink for audit events, provided as the `audit` singleton service.
 * Functions do not call it directly: they write through the per-invocation
 * {@link AuditLog} from {@link createInvocationAudit}, which adds the caller's
 * identity and applies the function's durability.
 *
 * `write` takes a whole batch when the sink supports it; otherwise events go
 * through `audit` one at a time.
 */
export interface AuditService {
  audit(event: AuditEvent): Promise<void>
  write?(batch: AuditEventBatch): Promise<void>
  /**
   * The read side. Optional because a sink can legitimately be write-only — a
   * queue producer that hands events to another system has nothing to read
   * back. A reader that finds this absent should say the trail is not readable
   * here rather than that it is empty; the two are very different answers.
   */
  query?(query: AuditQuery): Promise<AuditQueryResult>
  /** Distinct users and types across the whole trail. Paired with {@link query}. */
  facets?(): Promise<AuditFacets>
  /**
   * Tamper evidence. A sink that chains or signs its events implements this to
   * re-check them and report whether the trail is intact. Optional: a sink with
   * no such mechanism leaves it absent, and a reader must treat absent as
   * "not verifiable", never as "intact".
   */
  verify?(): Promise<AuditVerifyResult>
}

/**
 * An audit sink that discards every event. Use it for local development and
 * tests where no trail is kept; it has no read side.
 *
 * @example snippet: shopServices
 */
export class NoopAuditService implements AuditService {
  async audit(_event: AuditEvent): Promise<void> {}

  async write(_batch: AuditEventBatch): Promise<void> {}
}

export type AuditLogWriteInput = Omit<AuditEvent, 'occurredAt'>

/**
 * The audit an invocation writes to. `write` is `Safe<>`-guarded like the
 * logger: an audit event carries `input` and `metadata` as `unknown`, so
 * nominality alone cannot stop a `SecretValue` landing in one. A secret
 * anywhere in the event, however deeply nested, collapses to `never`.
 *
 * An unrevealed `SecretValue` would serialize as `[secret]` anyway; the guard
 * is what makes that an explicit choice rather than a near miss.
 */
export interface AuditLog {
  readonly config: ResolvedAuditConfig | undefined
  write<E extends AuditLogWriteInput>(event: Safe<E>): Promise<void>
  flush(): Promise<void>
  close(): Promise<void>
}

class DisabledInvocationAudit implements AuditLog {
  public readonly config = undefined
  private warned = false

  constructor(
    private readonly wire: PikkuWire<any, any, any, CoreUserSession>,
    private readonly logger?: Logger
  ) {}

  async write(_event: AuditLogWriteInput): Promise<void> {
    if (!this.warned) {
      this.warned = true
      // knowledge: decisions/security/a-dropped-audit-write-is-always-logged.md
      const logger = this.wire.logger ?? this.logger
      logger?.warn?.(
        `audit.write() dropped for '${this.wire.functionId ?? 'unknown function'}' — the function has no audit config (set audit: true on it)`
      )
    }
  }

  async flush(): Promise<void> {}

  async close(): Promise<void> {}
}

class InvocationAuditLog implements AuditLog {
  private readonly buffer: AuditEvent[] = []

  constructor(
    public readonly config: ResolvedAuditConfig,
    private readonly service: AuditService,
    private readonly wire: PikkuWire<any, any, any, CoreUserSession>,
    private readonly logger?: Logger
  ) {}

  async write(event: AuditLogWriteInput): Promise<void> {
    const resolved = this.resolveEvent(event)

    if (this.config.durability === 'transactional') {
      await this.service.audit(resolved)
      return
    }

    this.buffer.push(resolved)
  }

  async flush(): Promise<void> {
    if (
      this.config.durability === 'transactional' ||
      this.buffer.length === 0
    ) {
      return
    }

    const batch = this.buffer.splice(0, this.buffer.length)
    const queryEvents = batch.filter((event) => event.queryId != null)
    if (queryEvents.length === 1) {
      queryEvents[0]!.queryId = null
    }

    try {
      if (this.service.write) {
        await this.service.write(batch)
        return
      }

      for (const event of batch) {
        await this.service.audit(event)
      }
    } catch (error) {
      const logger = this.wire.logger ?? this.logger
      logger?.warn?.('best-effort audit flush failed', error)
    }
  }

  async close(): Promise<void> {
    await this.flush()
  }

  private resolveEvent(event: AuditLogWriteInput): AuditEvent {
    return {
      functionId: this.wire.functionId,
      wireType: this.wire.wireType,
      wireId: this.wire.wireId,
      traceId: this.wire.traceId,
      userIdentity:
        event.userIdentity ?? resolveAuditUserIdentityFromWire(this.wire),
      ...event,
      // Given here so a sink keys rows on something unique to the event, and a
      // redelivered batch keeps the same ids. `queryId` repeats between calls.
      eventId: event.eventId ?? globalThis.crypto.randomUUID(),
      occurredAt: new Date().toISOString(),
    }
  }
}

export const resolveAuditConfig = (
  config?: AuditConfig
): ResolvedAuditConfig | undefined => {
  if (config === true) {
    return { durability: 'best-effort' }
  }

  if (!config) {
    return undefined
  }

  return {
    durability: config.durability ?? 'best-effort',
  }
}

/**
 * Creates the {@link AuditLog} for one invocation, normally from your
 * wire-services factory.
 *
 * When the function did not opt in with `audit`, the returned log drops every
 * write and logs a warning once, so a missing opt-in is visible rather than
 * silent.
 *
 * @param service - the singleton audit sink
 * @param wire - the invocation's wire, which supplies the audit config and the
 * caller's identity
 * @param logger - used for the dropped-write warning when the wire has no
 * logger
 *
 * @example snippet: shopWireServices
 */
export const createInvocationAudit = (
  service: AuditService,
  wire: PikkuWire<any, any, any, CoreUserSession>,
  logger?: Logger
): AuditLog => {
  if (!wire.audit) {
    return new DisabledInvocationAudit(wire, logger)
  }

  return new InvocationAuditLog(wire.audit, service, wire, logger)
}

export const resolveAuditUserIdentityFromWire = (
  wire: PikkuWire<any, any, any, CoreUserSession>
): AuditUserIdentity | undefined => {
  const session = wire.session as CoreUserSession | undefined
  const userIdentity: AuditUserIdentity = {
    userId: session?.userId,
    orgId: session?.orgId,
    pikkuUserId: wire.pikkuUserId,
  }

  if (
    !userIdentity.userId &&
    !userIdentity.orgId &&
    !userIdentity.pikkuUserId
  ) {
    return undefined
  }

  return userIdentity
}
