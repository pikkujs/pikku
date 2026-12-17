import { UnauthorizedError } from '@pikku/core/errors'
import type { CredentialService } from '@pikku/core/services'
import { digest } from './oauth.js'

export type Project = { organizationId: string; projectId: string }
export type Application = { stageId: string; stageType: string }
export type Consumer = Project &
  (
    | ({ purpose: 'application' } & Application)
    | { purpose: 'research'; runId: string }
  )
type Permission = { credential: string; scopes: readonly string[] }
type StageAccess = Project &
  Application &
  Permission & { purpose: 'application' }

export type Connection<T> = Project &
  Permission & { id: string; read: () => Promise<T> }
export type ConnectorOperation<T> = {
  effect: 'read' | 'write'
  scopes: readonly string[]
  execute: (credential: T, resource: string) => Promise<unknown>
}
export type ConnectorTools = {
  operations: readonly string[]
  execute: (operation: string) => Promise<unknown>
}
export type ConnectorGrant = {
  forConsumer: (consumer: Consumer) => ConnectorTools
  revoke: () => void
}

function denied(): never {
  throw new UnauthorizedError(
    'This connection has not been approved for this use.'
  )
}

const sameProject = (a: Project, b: Project) =>
  a.organizationId === b.organizationId && a.projectId === b.projectId
const sameConsumer = (a: Consumer, b: Consumer) =>
  sameProject(a, b) &&
  (a.purpose === 'research'
    ? b.purpose === 'research' && a.runId === b.runId
    : b.purpose === 'application' &&
      a.stageId === b.stageId &&
      a.stageType === b.stageType)
const included = (granted: readonly string[], requested: readonly string[]) =>
  requested.length > 0 && requested.every((s) => !!s && granted.includes(s))

export function assertApplication(approval: StageAccess, request: StageAccess) {
  if (
    !sameConsumer(approval, request) ||
    approval.credential !== request.credential ||
    !included(approval.scopes, request.scopes)
  )
    denied()
}

/** Pin the exact local credential approved by the owner. A replacement needs new consent. */
export async function credentialConnection<T>(
  store: Pick<CredentialService, 'get'>,
  source: Project & Permission & { userId?: string }
): Promise<Connection<T>> {
  const { credential, userId, projectId, organizationId } = source
  const load = async () => {
    const value = await store.get<T>(credential, userId)
    if (value == null) return denied()
    return value
  }
  const fingerprint = digest(JSON.stringify(await load()))
  return {
    id: crypto.randomUUID(),
    projectId,
    organizationId,
    credential,
    scopes: [...source.scopes],
    read: async () => {
      const value = await load()
      if (digest(JSON.stringify(value)) !== fingerprint) denied()
      return value
    },
  }
}

/** Called by the trusted host after consent. Only the resulting tools cross the agent boundary. */
export function approveConnector<T>(
  source: Connection<T>,
  connector: {
    credential: string
    operations: Readonly<Record<string, ConnectorOperation<T>>>
  },
  approval: {
    consumer: Consumer
    resource: string
    operations: readonly string[]
    expiresAt?: number
  }
): ConnectorGrant {
  const { resource, expiresAt } = approval
  const consumer = { ...approval.consumer }
  const research = consumer.purpose === 'research'
  if (
    !source.id ||
    !source.projectId ||
    !source.organizationId ||
    !sameProject(source, consumer) ||
    source.credential !== connector.credential ||
    !resource.trim() ||
    !approval.operations.length ||
    (research
      ? !consumer.runId || !expiresAt
      : consumer.purpose !== 'application' ||
        !consumer.stageId ||
        !consumer.stageType) ||
    (expiresAt !== undefined &&
      (!Number.isFinite(expiresAt) || expiresAt <= Date.now()))
  )
    denied()
  const allowed = new Map<string, ConnectorOperation<T>['execute']>()
  for (const name of approval.operations) {
    if (!Object.hasOwn(connector.operations, name)) denied()
    const op = connector.operations[name]
    if (
      !op ||
      (op.effect !== 'read' && (research || op.effect !== 'write')) ||
      !included(source.scopes, op.scopes)
    )
      denied()
    allowed.set(name, op.execute)
  }
  const read = source.read
  let revoked = false
  const check = () => {
    if (revoked || (expiresAt !== undefined && expiresAt <= Date.now()))
      denied()
  }
  return {
    revoke() {
      revoked = true
    },
    forConsumer(caller) {
      check()
      if (!sameConsumer(consumer, caller)) denied()
      return Object.freeze({
        operations: Object.freeze([...allowed.keys()]),
        async execute(name: string) {
          check()
          const perform = allowed.get(name)
          if (!perform) return denied()
          const credential = await read()
          check()
          return perform(credential, resource)
        },
      })
    },
  }
}
