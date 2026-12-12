import { callAuthApi } from './auth-errors.js'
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

/**
 * Gives an app a new secret and returns it once; the old one stops working.
 *
 * Goes through the plugin's own `rotateClientSecret`, which only the app's
 * owner may call, so a short session is made for the owner and used as a bearer
 * token (the `bearer()` plugin must be wired) and removed again straight after.
 */
export const rotateAuthOAuthClientSecret = async (
  auth: AuthGetter,
  clientId: string
): Promise<string> => {
  const { instance, ctx } = await context(auth)
  const client = await findClient(ctx, clientId)
  if (!client.clientSecret) {
    throw new BadRequestError('That app has no secret (it is a public client)')
  }
  if (!client.userId) {
    throw new BadRequestError(
      'That app has no owner, and only its owner can rotate its secret: set an owner first'
    )
  }
  if (!(ctx.options?.plugins ?? []).some((p: any) => p?.id === 'bearer')) {
    throw new NotImplementedError(
      'Rotating a secret requires the bearer() plugin to be wired into better-auth'
    )
  }
  let session: any
  try {
    session = await ctx.internalAdapter.createSession(client.userId)
  } catch (error: any) {
    throw new BadRequestError(
      `A session cannot be made for the app's owner (${error?.message ?? 'refused'}); give the app another owner first`
    )
  }
  try {
    // The bearer plugin may insist on a signed token, so sign it the way it checks.
    const bearer = encodeURIComponent(
      `${session.token}.${await sign(ctx.secret, session.token)}`
    )
    const rotated: any = await callAuthApi(() =>
      (instance.api as any).rotateClientSecret({
        headers: new Headers({ authorization: `Bearer ${bearer}` }),
        body: { client_id: clientId },
      })
    )
    const secret = rotated?.client_secret ?? rotated?.clientSecret
    if (!secret) {
      throw new Error('better-auth did not return a new secret')
    }
    return secret
  } finally {
    await ctx.internalAdapter.deleteSession(session.token)
  }
}

/** HMAC-SHA256 as padded base64, how a signed session cookie is signed. */
const sign = async (secret: string, value: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const bytes = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  )
  return btoa(String.fromCharCode(...bytes))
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
