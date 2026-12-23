import type { AtomicStoreService } from './atomic-store-service.js'

export interface AIGatewayModelAssignment {
  alias: string
  target: string
  revision: number
}

/** Persistent model assignments for one gateway namespace. */
export interface AIGatewayService {
  /** Seed missing aliases at revision zero. Preserve existing operator choices. */
  seedModelAssignments(bindings: ReadonlyMap<string, string>): Promise<void>
  getModelAssignment(
    alias: string
  ): Promise<AIGatewayModelAssignment | undefined>
  /** Return the next revision, or undefined if the alias or revision no longer matches. */
  updateModelAssignment(
    change: AIGatewayModelAssignment,
    updatedBy: string
  ): Promise<AIGatewayModelAssignment | undefined>
}

export interface AIGatewayPrice {
  input: number
  output: number
}

export interface AIGatewayRevision<T> {
  value: T | null
  revision: number
}

export interface AIGatewayAttempt {
  id: string
  started: number
  keyId: string
  project: string
  environment: string
  period: string
  target: string
  alias?: string
  mode: 'strict' | 'estimated'
  quote: {
    output: number
    budgets: Record<string, number>
    reserved: number
    price: AIGatewayPrice | null
    priceSource: string | null
    maxConcurrent?: number
  }
}

export interface AIGatewayReceipt {
  id: string
  payload: string
}

export interface AIGatewayDelivery extends AIGatewayReceipt {
  cursor: string
}

/** All operations, leases and receipts share one namespace. */
export interface AIGatewayCacheService {
  readonly atomicStore: AtomicStoreService
  durability(): Promise<'strict' | 'standard'>
  pending(ids: readonly string[]): Promise<AIGatewayAttempt[]>
  receipts(limit: number): Promise<AIGatewayDelivery[]>
  acknowledge(cursors: readonly string[]): Promise<void>
}

/** Resolve only after committing. Replays must have identical payloads. */
export interface AIGatewayUsageService {
  write(rows: readonly AIGatewayReceipt[]): Promise<void>
}
