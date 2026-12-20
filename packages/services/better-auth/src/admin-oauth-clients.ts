import type { ScopeService } from '@pikku/core/services'
import { resolveServiceAccount } from './service-account.js'
import { symmetricEncrypt } from 'better-auth/crypto'
import {
  BadRequestError,
  NotFoundError,
  NotImplementedError,
} from '@pikku/core/errors'
import type { AuthGetter } from './admin-users.js'

/*
 * OAuth client administration for the admin addon, against the
 * `@better-auth/oauth-provider` tables.
 */

const context = async (auth: AuthGetter) => {
  if (!auth) {
    throw new NotImplementedError(
      'OAuth app management requires better-auth to be wired (services.auth is missing)'
    )
  }
  const instance = await auth()
  const ctx = await instance.$context
  if (
    !(ctx.options?.plugins ?? []).some((p: any) => p?.id === 'oauth-provider')
  ) {
    throw new NotImplementedError(
      'OAuth app management requires the oauthProvider() plugin to be wired into better-auth'
    )
  }
  return { instance, ctx }
}

const findClient = async (ctx: any, clientId: string) => {
  const client = await ctx.adapter.findOne({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }],
  })
  if (!client) {
    throw new NotFoundError('OAuth app not found')
  }
  return client
}

/** SHA-256 as base64url without padding: how oauth-provider hashes a client secret. */
const hashSecret = async (value: string): Promise<string> => {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  )
  return btoa(String.fromCharCode(...digest))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

const RANDOM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

const randomSecret = (length = 32) => {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (byte) => RANDOM[byte % RANDOM.length]).join('')
}

/**
 * Gives an app a new secret and returns it once; the old one stops working.
 *
 * The secret is written straight to the client row, stored the way the
 * oauth-provider plugin was configured to store one (`storeClientSecret`:
 * hashed by default, encrypted, or the host's own hash or encrypt function),
 * with its configured generator and prefix. No session is borrowed, so no
 * session hook runs and a paused owner makes no difference.
 */
export const rotateAuthOAuthClientSecret = async (
  auth: AuthGetter,
  clientId: string
): Promise<string> => {
  const { ctx } = await context(auth)
  const client = await findClient(ctx, clientId)
  if (!client.clientSecret) {
    throw new BadRequestError('That app has no secret (it is a public client)')
  }
  const opts: any =
    (ctx.options?.plugins ?? []).find((p: any) => p?.id === 'oauth-provider')
      ?.options ?? {}
  // As upstream's rotation does: a trusted (first-party, config-declared) client
  // has no stored secret to change, and a public client has no secret at all.
  if (opts.cachedTrustedClients?.has?.(clientId)) {
    throw new BadRequestError(
      "That app is declared in the app's configuration, so its secret cannot be rotated here"
    )
  }
  if (client.tokenEndpointAuthMethod === 'none') {
    throw new BadRequestError(
      'That app does not use a secret (it authenticates with none)'
    )
  }
  const secret: string = opts.generateClientSecret?.() || randomSecret()
  const method =
    opts.storeClientSecret ?? (opts.disableJwtPlugin ? 'encrypted' : 'hashed')
  let stored: string
  if (method === 'hashed') {
    stored = await hashSecret(secret)
  } else if (method === 'encrypted') {
    stored = await symmetricEncrypt({ key: ctx.secretConfig, data: secret })
  } else if (typeof method === 'object' && 'hash' in method) {
    stored = await method.hash(secret)
  } else if (typeof method === 'object' && 'encrypt' in method) {
    stored = await method.encrypt(secret)
  } else {
    throw new BadRequestError(
      'This app stores client secrets in a way that cannot be rotated here'
    )
  }
  await ctx.adapter.update({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }],
    update: { clientSecret: stored, updatedAt: new Date() },
  })
  return `${opts.prefix?.clientSecret ?? ''}${secret}`
}

/** Revokes every live access and refresh token of an app. Returns how many were live. */
export const revokeAuthOAuthClientTokens = async (
  auth: AuthGetter,
  clientId: string
): Promise<number> => {
  const { ctx } = await context(auth)
  await findClient(ctx, clientId)
  const now = new Date()
  let revoked = 0
  for (const model of ['oauthAccessToken', 'oauthRefreshToken']) {
    const live = await ctx.adapter.findMany({
      model,
      where: [{ field: 'clientId', value: clientId }],
      select: ['id', 'revoked', 'expiresAt'],
      limit: 100000,
    })
    const open = live.filter(
      (t: any) => !t.revoked && new Date(t.expiresAt).getTime() > now.getTime()
    )
    if (live.length) {
      await ctx.adapter.updateMany({
        model,
        where: [
          { field: 'clientId', value: clientId },
          { field: 'revoked', value: null },
        ],
        update: { revoked: now },
      })
    }
    revoked += open.length
  }
  return revoked
}

/** Disables or re-enables an app. A disabled app is refused at the token endpoint. */
export const setAuthOAuthClientDisabled = async (
  auth: AuthGetter,
  { clientId, disabled }: { clientId: string; disabled: boolean }
): Promise<void> => {
  const { ctx } = await context(auth)
  await findClient(ctx, clientId)
  await ctx.adapter.update({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }],
    update: { disabled, updatedAt: new Date() },
  })
}

export async function bindAuthOAuthServiceAccount(
  auth: AuthGetter,
  scopeService: ScopeService | undefined,
  {
    clientId,
    serviceAccount,
  }: { clientId: string; serviceAccount: string | null }
) {
  const { ctx, instance } = await context(auth)
  if (!ctx.tables?.serviceAccountClient)
    throw new BadRequestError('Enable service accounts before binding clients')
  const where = [{ field: 'clientId', value: clientId }]
  if (serviceAccount === null) {
    await ctx.adapter.delete({ model: 'serviceAccountClient', where })
    return
  }
  const client = await findClient(ctx, clientId)
  if (
    client.disabled ||
    client.tokenEndpointAuthMethod === 'none' ||
    !client.grantTypes?.includes('client_credentials') ||
    !client.clientCredentialsScopes?.length
  )
    throw new BadRequestError(
      'Select an active confidential client with client credentials scopes'
    )
  const account = await resolveServiceAccount(
    instance,
    serviceAccount,
    scopeService
  )
  if (!account.oauth || !account.roles.length)
    throw new BadRequestError('OAuth access is disabled for this account')
  const prior = await ctx.adapter.findOne({
    model: 'serviceAccountClient',
    where,
  })
  if (prior?.userId === account.userId && prior.clientRecordId === client.id)
    return
  if (prior)
    throw new BadRequestError(
      'Remove the current binding before assigning another service account'
    )
  await ctx.adapter.create({
    model: 'serviceAccountClient',
    data: {
      clientId,
      clientRecordId: client.id,
      userId: account.userId,
      boundAt: new Date(),
    },
  })
}

/** Hands an app to a different owner. */
export const setAuthOAuthClientOwner = async (
  auth: AuthGetter,
  { clientId, ownerId }: { clientId: string; ownerId: string }
): Promise<void> => {
  const { ctx } = await context(auth)
  await findClient(ctx, clientId)
  if (!(await ctx.internalAdapter.findUserById(ownerId))) {
    throw new NotFoundError('Owner not found')
  }
  await ctx.adapter.update({
    model: 'oauthClient',
    where: [{ field: 'clientId', value: clientId }],
    update: { userId: ownerId },
  })
}
