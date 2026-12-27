import { withTransport } from './transport.js'
import { randomUUID } from 'node:crypto'
import {
  bindOperation,
  type Connection,
  type Consumer,
  type ConnectorGrant,
} from './access.js'
import type { AuditService } from '@pikku/core/services'
import { loadConnector, versionOf } from './catalogue.js'

export {
  publishedAddons,
  previewAddonChanges,
  addonViews,
  readAddonView,
  type PublishedAddon,
} from './views.js'
export { bearerTransport } from './transport.js'
export { connectors, connectorVersions } from './catalogue.js'

export type Intent = {
  consumer: Consumer
  userId: string
  initiator: 'agent' | 'application' | 'user'
  connectionId: string
  packageName: string
  version: string
  operation: string
  resource: string
  effect: 'read' | 'write'
  method: string
  url: string
  input: unknown
}

export type BrokerHost = {
  authorize: (intent: Readonly<Intent>) => Promise<'allow' | 'ask' | 'deny'>
  audit: AuditService
}

export class ApprovalRequired extends Error {
  constructor() {
    super('This operation requires approval')
  }
}

// Only trusted host code supplies bindings. The transport owns the destination,
// credential injection and the exact operation-specific request constraints.
export type Binding<T> = {
  packageName: string
  version?: string
  operation: string
  credential: string
  scopes: readonly string[]
  effect: Intent['effect']
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  url: (resource: string) => string
  variables?: Readonly<Record<string, string>>
  publicFields?: Readonly<Record<string, string>>
  input: (resource: string) => unknown
  send: (credential: T, url: string, init: RequestInit) => Promise<Response>
  project: (result: unknown) => unknown
}

export type Approval = {
  consumer: Consumer
  userId: string
  initiator: Intent['initiator']
  resource: string
  expiresAt?: number
}

async function authorize(host: BrokerHost, intent: Intent, id: string) {
  const { consumer, userId, initiator, version, effect } = intent
  const traceId = randomUUID()
  const record = (type: string, outcome?: 'success' | 'denied' | 'failed') =>
    host.audit.audit({
      type,
      source: 'explicit',
      occurredAt: new Date().toISOString(),
      traceId,
      functionId: id,
      outcome,
      userIdentity: { userId, orgId: consumer.organizationId },
      metadata: {
        projectId: consumer.projectId,
        purpose: consumer.purpose,
        scope:
          consumer.purpose === 'research' ? consumer.runId : consumer.stageId,
        initiator,
        version,
        effect,
        connectionId: intent.connectionId,
      },
    })
  const decision = await host.authorize(structuredClone(intent))
  if (decision !== 'allow') {
    if (decision === 'ask') {
      await record('connector.approval-required')
      throw new ApprovalRequired()
    }
    await record('connector.denied', 'denied')
    throw new Error('Connector operation denied')
  }
  return record
}

async function invoke<T>(
  intent: Intent,
  binding: Pick<
    Binding<T>,
    'credential' | 'send' | 'project' | 'variables' | 'publicFields'
  >,
  read: Connection<T>['read'],
  checkGrant: () => void
) {
  const { packageName, operation, input, method, url } = intent
  const { credential, variables, send, project } = binding
  const entry = (await loadConnector(packageName, intent.version)).get(
    operation
  )
  if (!entry) throw new Error('Unsupported connector operation')
  const { handler, services } = entry
  const data = handler.input
    ? await handler.input.parseAsync(structuredClone(input))
    : undefined
  const scoped = await services(
    credential,
    variables ?? {},
    binding.publicFields
  )
  const value = await withTransport(
    async (target, init) => {
      if ((init.method ?? 'GET') !== method || target !== url)
        throw new Error('Unexpected connector request')
      // Only the content type and body come from the connector. Never
      // forward a service's own Authorization, cookies or redirect policy.
      const headers = new Headers()
      const contentType = new Headers(init.headers).get('content-type')
      if (contentType) headers.set('content-type', contentType)
      checkGrant()
      const secret = await read()
      checkGrant()
      return send(secret, url, {
        method,
        headers,
        body: init.body,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
    },
    () => handler.func(scoped, data)
  )
  return project(
    handler.output ? await handler.output.parseAsync(value) : value
  )
}

export class AddonBroker {
  constructor(private readonly host: BrokerHost) {}

  grant<T>(
    source: Connection<T>,
    binding: Binding<T>,
    approval: Approval
  ): ConnectorGrant {
    const {
      packageName,
      operation,
      credential,
      scopes,
      effect,
      method,
      send,
      project,
    } = binding
    const version = versionOf(packageName, binding.version)
    const { userId, initiator, resource, expiresAt } = approval
    const consumer = Object.freeze({ ...approval.consumer })
    if (
      !userId ||
      !['agent', 'application', 'user'].includes(initiator) ||
      !operation ||
      (effect === 'read' && method !== 'GET')
    ) {
      throw new Error('Invalid connector binding')
    }
    const target = new URL(binding.url(resource))
    if (
      target.protocol !== 'https:' ||
      target.username ||
      target.password ||
      target.hash
    )
      throw new Error('Invalid connector URL')
    const publicFields =
      binding.publicFields && Object.freeze({ ...binding.publicFields })
    const variables = Object.freeze({ ...binding.variables })
    const input = structuredClone(binding.input(resource))
    const intent = {
      packageName,
      version,
      operation,
      effect,
      consumer,
      userId,
      initiator,
      connectionId: source.id,
      method,
      url: target.href,
      resource,
      input,
    }
    const id = packageName + ':' + operation
    const host = this.host
    const read = source.read
    return bindOperation(
      source,
      { credential, scopes, effect },
      consumer,
      resource,
      expiresAt,
      id,
      async (check) => {
        const record = await authorize(host, intent, id)
        check()
        await record('connector.started')
        let result: unknown
        try {
          result = await invoke(
            intent,
            { credential, variables, publicFields, send, project },
            read,
            check
          )
        } catch {
          await record('connector.failed', 'failed')
          throw new Error('Connector operation failed')
        }
        await record('connector.completed', 'success')
        return result
      }
    )
  }
}
export { localConnections } from './local.js'
export {
  KeyCalls,
  type ActionDetails,
  type CallResult,
  type KeyService,
  type ServiceAction,
  type ServiceCall,
} from './calls.js'
export { publicFetch, type PublicFetchOptions } from './addresses.js'
export { OAuthConnections, type ConnectionLock } from './connections.js'
export {
  oauthClients,
  browserCookie,
  requestScope,
  type ConnectorFetch,
  type OAuthClient,
} from './oauth.js'
export { resourceId, type ResearchReader } from './research.js'
export {
  researchAction,
  stageAction,
  type ResearchAction,
  type Rule,
} from './actions.js'
