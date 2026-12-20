import { createHash } from 'node:crypto'
import { BadGatewayError, BadRequestError } from '@pikku/core/errors'
import type { AuditService } from '@pikku/core/services'
import {
  resourceId,
  projectFields,
  selected as selectResearchFields,
} from './research.js'
import type { Application, Project } from './access.js'
import type { ConnectionTarget, OAuthConnections } from './connections.js'
import type { Decision, ResearchAction, Rule } from './decisions.js'
import {
  AddonBroker,
  bearerTransport,
  type Binding,
  type Intent,
} from './index.js'
import { versionOf } from './catalogue.js'

export type { ResearchAction, Rule }
type Result = {
  state: Exclude<Decision['state'], 'authorized'> | 'ready'
  requestId?: string
  rule: Rule
  resource?: string
}
type Reviewed = Awaited<ReturnType<OAuthConnections['review']>>
const fingerprint = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex')

async function audited<T>(
  review: Reviewed,
  action: ResearchAction['action'],
  userId: string,
  operation: string,
  audit: AuditService,
  run: () => Promise<T>
): Promise<Result & { value?: T }> {
  const {
    decision: { state, rule, requestId },
    scope,
    connection,
  } = review
  const record = (status: string, outcome?: 'failed' | 'success' | 'denied') =>
    audit.audit({
      source: 'explicit',
      type: 'connector.review.' + status,
      occurredAt: new Date().toISOString(),
      traceId: requestId,
      functionId: operation,
      outcome,
      userIdentity: { userId, orgId: scope.organizationId },
      metadata: {
        projectId: scope.projectId,
        stageId: scope.application?.stageId,
        connectionId: connection.id,
        rule,
        action,
      },
    })
  if (action !== 'status')
    await record(state, state === 'denied' ? 'denied' : undefined)
  if (state !== 'authorized') return { state, rule, requestId }
  let value: T
  try {
    value = await run()
  } catch {
    await record('failed', 'failed')
    throw new BadGatewayError('Could not complete the approved operation.')
  }
  await record('completed', 'success')
  return { state: 'ready', rule, requestId, value }
}

async function invoke(
  review: Reviewed,
  userId: string,
  binding: Binding<string>,
  resource: string,
  audit: AuditService,
  initiator: Intent['initiator']
) {
  const { scope, connection, decision } = review
  if (decision.state !== 'authorized' || !decision.requestId)
    throw new Error('Missing approval')
  const project = {
    organizationId: scope.organizationId,
    projectId: scope.projectId,
  }
  const consumer = scope.application
    ? { ...project, purpose: 'application' as const, ...scope.application }
    : { ...project, purpose: 'research' as const, runId: decision.requestId }
  const broker = new AddonBroker({
    audit,
    authorize: async () => (decision.state === 'authorized' ? 'allow' : 'deny'),
  })
  const grant = broker.grant(connection, binding, {
    consumer,
    userId,
    initiator,
    resource,
    expiresAt: Date.now() + 60000,
  })
  try {
    const tools = grant.forConsumer(consumer)
    return await tools.execute(tools.operations[0])
  } finally {
    grant.revoke()
  }
}

export async function researchAction(
  connections: OAuthConnections,
  target: ConnectionTarget & Partial<Project>,
  userId: string,
  policy: string,
  input: ResearchAction,
  audit: AuditService
): Promise<Result & { items?: string[] }> {
  const definition = connections.reader(target, policy)
  const { packageName, operation, links, fields } = definition
  const version = operation ? versionOf(packageName ?? '') : undefined
  const service =
    'research:' +
    target.registrationId +
    ':' +
    (operation ?? 'inspect') +
    ':' +
    (version ?? policy)
  const link = input.resource ?? ''
  const resource =
    input.action === 'rule' || (input.action === 'status' && !input.requestId)
      ? ''
      : resourceId(links, link)
  if (Boolean(links.length) !== definition.url.includes('{id}'))
    throw new BadRequestError('Invalid source.')
  const url = definition.url.replaceAll('{id}', resource)
  const review = await connections.review(
    target,
    userId,
    'research',
    service,
    fingerprint([policy, version, resource, url]),
    input
  )
  const { value, ...result } = await audited(
    review,
    input.action,
    userId,
    service,
    audit,
    async () => {
      if (!operation) {
        const token = await review.connection.read()
        const response = await bearerTransport(review.send)(token, url, {
          method: 'GET',
          redirect: 'error',
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        })
        return selectResearchFields(response, fields, token)
      }
      const data = Object.fromEntries(
        Object.entries(definition.input ?? {}).map(([k, v]) => [
          k,
          typeof v === 'string' ? v.replaceAll('{id}', resource) : v,
        ])
      )
      let secret = ''
      return (await invoke(
        review,
        userId,
        {
          packageName: packageName!,
          version,
          operation,
          credential: definition.credential,
          scopes: definition.scopes,
          method: 'GET',
          effect: 'read',
          variables: definition.variables,
          url: () => url,
          input: () => data,
          send: async (token, url, init) => {
            secret = token
            const response = await bearerTransport(review.send)(
              token,
              url,
              init
            )
            if (!response.ok || !response.body) throw new Error('Unavailable')
            let size = 0
            return new Response(
              response.body.pipeThrough(
                new TransformStream<Uint8Array, Uint8Array>({
                  transform(chunk, controller) {
                    size += chunk.byteLength
                    if (size > 4_000_000) throw new Error('Response too large')
                    controller.enqueue(chunk)
                  },
                })
              )
            )
          },
          project: (doc) => projectFields(doc, fields, secret),
        },
        resource,
        audit,
        'agent'
      )) as string[]
    }
  )
  return {
    ...result,
    items: value,
    resource:
      resource && links.length
        ? links.find((prefix) => link.startsWith(prefix)) + resource
        : undefined,
  }
}

export async function stageAction(
  connections: OAuthConnections,
  target: ConnectionTarget & Project & Application,
  userId: string,
  binding: Binding<string>,
  input: ResearchAction,
  audit: AuditService,
  initiator: Intent['initiator']
): Promise<Result & { value?: unknown }> {
  const resource = input.resource ?? ''
  if (!resource.trim() && input.action !== 'rule' && input.action !== 'status')
    throw new BadRequestError('Select a resource.')
  const { packageName, operation, effect, credential, scopes, method } = binding
  const version = versionOf(packageName, binding.version)
  const key = [initiator, packageName, version, operation, effect].join(':')
  const url = binding.url(resource)
  const data = structuredClone(binding.input(resource))
  const variables = { ...binding.variables }
  const publicFields = binding.publicFields && { ...binding.publicFields }
  const intent = fingerprint([
    key,
    resource,
    credential,
    scopes,
    method,
    url,
    data,
    variables,
    ...(publicFields ? [publicFields] : []),
  ])
  const fixed = {
    ...binding,
    version,
    publicFields,
    scopes: [...scopes],
    variables,
    url: () => url,
    input: () => data,
  }
  const review = await connections.review(
    target,
    userId,
    'application',
    key,
    intent,
    input
  )
  return audited(review, input.action, userId, key, audit, () =>
    invoke(review, userId, fixed, resource, audit, initiator)
  )
}
