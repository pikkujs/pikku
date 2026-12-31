import type { IncidentLatencyHistory } from './windows.js'
import type { IssueReportReceipt, Obligation } from './domain.js'
import type {
  Incident,
  IncidentDecision,
  IncidentToolConfirmation,
  IncidentEvent,
  IncidentEventType,
  IncidentWorkflowVersion,
  Issue,
  TerminalOutcome,
  RecoveryCondition,
} from './contracts.js'

export interface IncidentDelivery {
  id: string
  destination: string
  event: IncidentEvent
  workflow?: IncidentWorkflowVersion
  paging?: boolean
  attempts: number
  nextAt: number
  status: 'pending' | 'leased' | 'failed'
  lease?: string
  sending?: boolean
  sentIdempotently?: boolean
  ambiguous?: boolean
  retryNotBefore?: number
}
export interface DeliveryReceipt {
  deliveryId: string
  destination: string
  eventId: string
  workflow?: IncidentWorkflowVersion
  at: number
  status:
    'delivered' | 'obsolete' | 'ambiguous' | 'replayed' | 'retry' | 'failed'
  reference?: string
  retryNotBefore?: number
  principalId?: string
  reason?: string
}
export interface IncidentState {
  latency?: IncidentLatencyHistory
  scopeRef?: string
  watermark?: number
  receipts?: DeliveryReceipt[]
  check?: {
    at: number
    ids: string[]
    healthy: Record<string, number>
    completeThrough?: number
    reports?: {
      id: string
      at: number
      cause: string
      receipt: IssueReportReceipt
    }[]
  }
  obligation?: Obligation
  issues: Issue[]
  incidents: Incident[]
  history: IncidentEvent[]
  deliveries: IncidentDelivery[]
  samples: (TerminalOutcome & { redeliveryIds?: string[] })[]
  commands: {
    id: string
    confirmation?: Pick<
      IncidentToolConfirmation,
      'tool' | 'confirmationId' | 'confirmedBy' | 'confirmedAt' | 'expiresAt'
    >
    causationId?: string
    payload: string
    result: Issue | Incident
  }[]
  lastBreach: number
  closedThrough: number
  lastInvestigation?: number
  recovery: Record<string, RecoveryCondition | null>
  decision: IncidentDecision
}
export interface IncidentStore {
  read(
    key: string
  ): Promise<{ revision: number; state: IncidentState } | undefined>
  compareAndSet(
    key: string,
    revision: number,
    state: IncidentState
  ): Promise<boolean>
}
export const emptyState = (): IncidentState => ({
  issues: [],
  incidents: [],
  history: [],
  deliveries: [],
  commands: [],
  samples: [],
  lastBreach: -1,
  closedThrough: -1,
  recovery: {},
  decision: { action: 'monitor', matches: [] },
})

/** @example snippet: incidentManager */
export class MemoryIncidentStore implements IncidentStore {
  private readonly groups = new Map<
    string,
    { revision: number; state: IncidentState }
  >()
  async read(key: string) {
    return structuredClone(this.groups.get(key))
  }
  async compareAndSet(key: string, revision: number, state: IncidentState) {
    if ((this.groups.get(key)?.revision ?? 0) !== revision) return false
    this.groups.set(key, {
      revision: revision + 1,
      state: structuredClone(state),
    })
    return true
  }
}

export type IncidentRejection =
  | { status: 'rejected'; retryable: false }
  | { status: 'rejected'; retryable: true; retryAfterMs?: number }

export interface IncidentSink {
  readonly id: string
  readonly idempotent?: boolean
  readonly paging?: boolean
  write(
    event: IncidentEvent,
    deliveryId: string
  ): Promise<void | { reference: string } | IncidentRejection>
}
export type IncidentMap = Readonly<Record<string, readonly IncidentEventType[]>>

/** @example snippet: incidentManager */
export class IncidentSinks {
  private readonly entries = new Map<
    string,
    { sink: IncidentSink; map: IncidentMap }
  >()
  add(sink: IncidentSink, map: IncidentMap) {
    if (
      !sink.id.trim() ||
      sink.id.startsWith('pikku:workflow:') ||
      this.entries.has(sink.id)
    )
      throw new Error('Missing or duplicate incident destination')
    this.entries.set(sink.id, { sink, map: structuredClone(map) })
  }
  resolve(destination: string, event: IncidentEvent) {
    const entry = this.entries.get(destination)
    if (
      entry &&
      Object.hasOwn(entry.map, event.type) &&
      entry.map[event.type].includes(event.event)
    )
      return entry.sink
  }
  destinations(event: IncidentEvent) {
    return [...this.entries.keys()].filter((id) => this.resolve(id, event))
  }
}
