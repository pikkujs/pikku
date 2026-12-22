import type { AtomicStoreService } from './atomic-store-service.js'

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
