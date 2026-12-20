import { UnauthorizedError } from '@pikku/core/errors'
import type { CredentialService } from '@pikku/core/services'
import { OAuthConnections, type ConnectionLock } from './connections.js'
import {
  browserCookie,
  digest,
  oauthClients,
  type ConnectorFetch,
} from './oauth.js'
import type { Project, Application } from './access.js'

const queues = new WeakMap<object, Map<string, Promise<void>>>()

/** For one host process. Replicated hosts supply a shared lock to OAuthConnections. */
export function localConnections(options: {
  project: Project
  application?: Application
  credentials: Pick<CredentialService, 'get' | 'set' | 'delete'>
  registrations: unknown
  origin: string
  send?: ConnectorFetch
}) {
  const { credentials, origin, registrations, send } = options
  const { organizationId, projectId } = options.project
  if (!organizationId || !projectId) throw new Error('A project is required.')
  const application = options.application && { ...options.application }
  if (application && (!application.stageId || !application.stageType))
    throw new Error('A stage is required.')
  const hex = Buffer.from(
    digest(
      JSON.stringify(
        application
          ? [
              'stage',
              organizationId,
              projectId,
              application.stageId,
              application.stageType,
            ]
          : ['project', organizationId, projectId]
      )
    ),
    'base64url'
  ).toString('hex')
  const scopeId =
    'project_' +
    [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20, 32),
    ].join('-')
  const locks = queues.get(credentials) ?? new Map<string, Promise<void>>()
  queues.set(credentials, locks)
  const lock: ConnectionLock = async (id, run) => {
    if (id !== scopeId)
      throw new UnauthorizedError('Unknown project connection.')
    const previous = locks.get(id)
    let release!: () => void
    const next = new Promise<void>((resolve) => {
      release = resolve
    })
    locks.set(id, next)
    try {
      await previous
      return await run({ scopeId, organizationId, projectId, application })
    } finally {
      release()
      if (locks.get(id) === next) locks.delete(id)
    }
  }
  const connections = new OAuthConnections(
    credentials,
    lock,
    oauthClients(registrations, origin),
    send
  )
  async function handle(request: Request, userId: string) {
    const url = new URL(request.url)
    const match = /^\/auth\/connectors\/([a-z0-9_-]+)\/(start|callback)$/.exec(
      url.pathname
    )
    if (
      !match ||
      url.origin !== new URL(origin).origin ||
      request.method !== 'GET'
    )
      return new Response(null, { status: 404 })
    if (!userId) return new Response(null, { status: 401 })
    const [, registrationId, action] = match
    const params = url.searchParams
    const state = params.get('state')
    if (
      !state ||
      ['state', 'iss', 'code', 'error'].some(
        (name) => params.getAll(name).length > 1
      )
    )
      return new Response(null, { status: 400 })
    const headers = new Headers({
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'content-type': 'text/plain; charset=utf-8',
    })
    const flags = '; Path=/; Secure; HttpOnly; SameSite=Lax'
    if (action === 'start') {
      const challenge = await connections.begin(
        registrationId,
        state,
        userId,
        url.pathname
      )
      headers.set('location', challenge.url)
      headers.set(
        'set-cookie',
        browserCookie(challenge.state) +
          '=' +
          challenge.browser +
          '; Max-Age=600' +
          flags
      )
      return new Response(null, { status: 302, headers })
    }
    const key = browserCookie(state) + '='
    const proof = request.headers
      .get('cookie')
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(key))
    const linked = await connections.finish({
      registrationId,
      userId,
      state,
      path: url.pathname,
      browser: proof?.slice(key.length) ?? null,
      iss: params.get('iss') ?? undefined,
      code: params.has('error') ? undefined : (params.get('code') ?? undefined),
    })
    headers.set('set-cookie', key + '; Max-Age=0' + flags)
    return new Response(
      linked
        ? 'Return to confirm the account.'
        : 'The account was not connected.',
      { headers }
    )
  }
  return {
    handle,
    connections,
    target: (registrationId: string) => ({ registrationId, scopeId }),
  }
}
