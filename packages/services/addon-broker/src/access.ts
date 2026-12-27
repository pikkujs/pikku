import { UnauthorizedError } from '@pikku/core/errors'

export type Project = { organizationId: string; projectId: string }
export type Application = { stageId: string; stageType: string }
export type Consumer = Project &
  (
    | ({ purpose: 'application' } & Application)
    | { purpose: 'research'; runId: string }
  )
type Permission = { credential: string; scopes: readonly string[] }
export type Connection<T> = Project &
  Permission & { id: string; read: () => Promise<T> }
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

export function bindOperation(
  source: Connection<unknown>,
  binding: Permission & { effect: 'read' | 'write' },
  consumer: Consumer,
  resource: string,
  expiresAt: number | undefined,
  operation: string,
  execute: (check: () => void) => Promise<unknown>
): ConnectorGrant {
  if (
    !source.id ||
    !source.projectId ||
    !source.organizationId ||
    !sameProject(source, consumer) ||
    source.credential !== binding.credential ||
    !included(source.scopes, binding.scopes) ||
    !resource.trim() ||
    (consumer.purpose === 'research'
      ? !consumer.runId || !expiresAt || binding.effect !== 'read'
      : consumer.purpose !== 'application' ||
        !consumer.stageId ||
        !consumer.stageType ||
        (binding.effect !== 'read' && binding.effect !== 'write')) ||
    (expiresAt !== undefined && !Number.isFinite(expiresAt))
  )
    denied()
  let revoked = false
  const check = () => {
    if (revoked || (expiresAt !== undefined && expiresAt <= Date.now()))
      denied()
  }
  check()
  const tools = Object.freeze({
    operations: Object.freeze([operation]),
    async execute(name: string) {
      check()
      if (name !== operation) return denied()
      return execute(check)
    },
  })
  return {
    revoke() {
      revoked = true
    },
    forConsumer(caller) {
      check()
      if (!sameConsumer(consumer, caller)) denied()
      return tools
    },
  }
}
