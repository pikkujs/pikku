import type { IncidentSeverity } from './contracts.js'
export interface IssueDefinition<T extends object> {
  name: string
  description: string
  input: { parse(value: unknown): T }
  key: readonly (keyof T & string)[]
  recovery: { kind: 'snapshot'; healthyChecks?: number }
}
export interface IssueReport<T> {
  eventId: string
  occurredAt: number
  data: T
}
export type IssueReportReceipt =
  { status: 'accepted'; issueId: string } | { status: 'superseded' }
export interface IssueSnapshot<T> {
  snapshotId: string
  observedAt: number
  partition: string
  complete: boolean
  findings: readonly T[]
}
export interface Deadline {
  commandId: string
  dueAt: number
  severity: IncidentSeverity
}
export interface Obligation {
  deadline?: Deadline
  receipt?: { commandId: string; at: number }
  fired?: boolean
}
/** @example snippet: warehouseIssue */
export function defineIssue<T extends object>(
  definition: IssueDefinition<T>
): IssueDefinition<T> {
  const count = definition.recovery.healthyChecks ?? 2
  if (
    !definition.name.trim() ||
    !definition.description.trim() ||
    !definition.key.length ||
    new Set(definition.key).size !== definition.key.length ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 100
  )
    throw new Error('Invalid issue definition')
  return definition
}
export async function findingKey<T extends object>(
  definition: IssueDefinition<T>,
  input: T
) {
  const parsed = definition.input.parse(input)
  const key = definition.key.map((k) => {
    const value = parsed[k]
    if (
      (typeof value === 'string' && value.trim() && value.length <= 256) ||
      (typeof value === 'number' && Number.isSafeInteger(value))
    )
      return value
    throw new Error('Invalid issue key')
  })
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(key))
  )
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
}
