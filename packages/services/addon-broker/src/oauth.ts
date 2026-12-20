import { createHash, randomBytes } from 'node:crypto'
import {
  BadGatewayError,
  ConflictError,
  UnauthorizedError,
} from '@pikku/core/errors'
import type { CredentialDefinitionsMeta } from '@pikku/core/credential'
import { z } from 'zod'
const SCOPE_RE =
  /^(?:project_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const nonce = () => randomBytes(32).toString('base64url')
export const digest = (value: string) =>
  createHash('sha256').update(value).digest('base64url')
const https = z
  .string()
  .url()
  .refine((value) => {
    const url = new URL(value)
    return (
      url.protocol === 'https:' && !url.username && !url.password && !url.hash
    )
  })
const field = z.array(z.string().regex(/^[A-Za-z0-9_-]+$/)).min(1)
const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/)
const oauth2 = z.object({
  appCredentialSecretId: z.string().min(1),
  tokenSecretId: z.string().min(1),
  authorizationUrl: https,
  tokenUrl: https,
  scopes: z.array(z.string().min(1)),
  additionalParams: z.record(z.string(), z.string()).optional(),
  pkce: z.boolean().optional(),
  scopeSeparator: z.enum([' ', ',']).optional(),
}) satisfies z.ZodType<NonNullable<CredentialDefinitionsMeta[string]['oauth2']>>

export const registrationsSchema = z.array(
  z.object({
    registrationId: id,
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    credential: z.object({ name: z.string().min(1), oauth2 }),
    scopes: z.array(z.string().regex(/^[^\s,]+$/)).min(1),
    issuer: https,
    auth: z.enum(['basic', 'body']),
    revokeUrl: https.optional(),
    account: z.object({ url: https, id: field, label: field }),
    research: z
      .object({
        label: z.string().trim().min(1).max(64),
        description: z.string().trim().min(1).max(180),
        packageName: z.string().max(128).optional(),
        operation: id
          .or(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,127}$/))
          .optional(),
        input: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
          .optional(),
        variables: z.record(z.string(), z.string()).optional(),
        links: z.array(https).max(10).default([]),
        url: https,
        fields: z.array(field).min(1).max(12),
      })
      .optional(),
  })
)

export function oauthClients(input: unknown, origin?: string | null) {
  const clients = new Map<string, OAuthClient>()
  if (input == null || !origin?.startsWith('https://')) return clients
  const parsed = registrationsSchema.safeParse(input)
  if (!parsed.success) throw new Error('Invalid connector registration.')
  for (const registration of parsed.data) {
    const {
      registrationId,
      credential,
      scopes,
      clientSecret: _secret,
      ...settings
    } = registration
    const config = credential.oauth2
    if (
      clients.has(registrationId) ||
      !scopes.every((scope) => config.scopes.includes(scope)) ||
      Object.keys(config.additionalParams ?? {}).some(
        (key) =>
          !['access_type', 'prompt', 'audience', 'resource'].includes(key)
      )
    )
      throw new Error('Invalid connector policy.')
    const redirectUri = new URL(
      '/auth/connectors/' + registrationId + '/callback',
      origin
    ).href
    const binding = digest(
      JSON.stringify({
        registrationId,
        credential,
        scopes,
        settings,
        redirectUri,
      })
    )
    clients.set(registrationId, { ...registration, redirectUri, binding })
  }
  return clients
}

export type OAuthClient = z.infer<typeof registrationsSchema>[number] & {
  redirectUri: string
  binding: string
}
export type ConnectorFetch = (
  url: string,
  init: RequestInit
) => Promise<Response>
export const browserCookie = (state: string) =>
  '__Host-connector-' + digest(state)
export const requestScope = (state: string) => {
  const [scopeId, secret, ...rest] = state.split('.')
  if (
    !scopeId ||
    !SCOPE_RE.test(scopeId) ||
    !secret ||
    !/^[\w-]{43}$/.test(secret) ||
    rest.length
  )
    throw new UnauthorizedError('Invalid connection request.')
  return scopeId.toLowerCase()
}

export const authorizationUrl = (
  client: OAuthClient,
  state: string,
  verifier: string
) => {
  const config = client.credential.oauth2
  const url = new URL(config.authorizationUrl)
  for (const [key, value] of Object.entries({
    ...config.additionalParams,
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    state,
    scope: client.scopes.join(config.scopeSeparator ?? ' '),
    code_challenge_method: 'S256',
    code_challenge: digest(verifier),
  }))
    url.searchParams.set(key, value)
  return url.href
}

async function request(send: ConnectorFetch, url: string, init: RequestInit) {
  try {
    return await send(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw new BadGatewayError('Could not reach the connected service.')
  }
}

const formValue = (value: string) =>
  new URLSearchParams({ v: value }).toString().slice(2)

function authenticated(client: OAuthClient, params: Record<string, string>) {
  const body = new URLSearchParams(params)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (client.auth === 'basic')
    headers.Authorization =
      'Basic ' +
      Buffer.from(
        formValue(client.clientId) + ':' + formValue(client.clientSecret)
      ).toString('base64')
  else {
    body.set('client_id', client.clientId)
    body.set('client_secret', client.clientSecret)
  }
  return { method: 'POST', headers, body }
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  token_type: z.string().regex(/^Bearer$/i),
  expires_in: z.coerce.number().int().positive().optional(),
  scope: z.string().optional(),
})

export async function exchange(
  send: ConnectorFetch,
  client: OAuthClient,
  input: { code: string; verifier: string } | { refresh: string }
) {
  const response = await request(
    send,
    client.credential.oauth2.tokenUrl,
    authenticated(
      client,
      'code' in input
        ? {
            code: input.code,
            code_verifier: input.verifier,
            grant_type: 'authorization_code',
            redirect_uri: client.redirectUri,
          }
        : { refresh_token: input.refresh, grant_type: 'refresh_token' }
    )
  )
  if (!response.ok) throw new ConflictError('Please reconnect the account.')
  const parsed = tokenSchema.safeParse(await response.json().catch(() => null))
  if (!parsed.success)
    throw new BadGatewayError('The provider returned an invalid token.')
  const { access_token, refresh_token, expires_in, scope } = parsed.data
  const scopes = scope === undefined ? client.scopes : scope.split(/[ ,]+/)
  if (
    !scopes.every((s) => client.scopes.includes(s)) ||
    !client.scopes.every((s) => scopes.includes(s))
  ) {
    await revoke(send, client, refresh_token ?? access_token)
    throw new ConflictError(
      'The approved permissions do not match this connection.'
    )
  }
  return {
    access: access_token,
    refresh: refresh_token ?? ('refresh' in input ? input.refresh : undefined),
    expiresAt: expires_in ? Date.now() + expires_in * 1000 : undefined,
  }
}

function valueAt(data: unknown, path: string[]) {
  let value = data
  for (const key of path) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key))
      throw new BadGatewayError('Could not identify the account.')
    value = (value as Record<string, unknown>)[key]
  }
  if (
    (typeof value !== 'string' && typeof value !== 'number') ||
    !String(value).trim() ||
    String(value).length > 512
  )
    throw new BadGatewayError('Could not identify the account.')
  return String(value)
}

export async function accountFor(
  send: ConnectorFetch,
  client: OAuthClient,
  access: string
) {
  const response = await request(send, client.account.url, {
    headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
  })
  if (!response.ok) throw new BadGatewayError('Could not identify the account.')
  const data: unknown = await response.json().catch(() => null)
  return {
    id: valueAt(data, client.account.id),
    label: valueAt(data, client.account.label),
  }
}

export async function revoke(
  send: ConnectorFetch,
  client: OAuthClient,
  token: string
) {
  if (!client.revokeUrl) return false
  return request(send, client.revokeUrl, authenticated(client, { token })).then(
    (r) => r.ok,
    () => false
  )
}
