import { pikkuFunc } from '#pikku/addon/function'
import { ListOAuthClientsOutput } from '../lib/org.schemas.js'
import { pluginIds, safeFindMany, toIso } from '../lib/people.js'
import { usersById } from '../lib/orgs.js'

/** A column that is a JSON list: the adapter hands back an array or the stored text. */
const list = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed)
        ? parsed.map(String)
        : value.split(/[\s,]+/).filter(Boolean)
    } catch {
      return value.split(/[\s,]+/).filter(Boolean)
    }
  }
  return []
}

export const listOAuthClients = pikkuFunc({
  title: 'List OAuth Apps',
  description:
    'The apps that sign in through this application (OAuth clients): owner, grants, scopes, when they last got a token and how many tokens are live, plus device codes waiting to be approved. Empty when the oauth-provider plugin is not installed.',
  tags: ['admin:apps'],
  expose: true,
  scopes: ['admin:apps:read'],
  output: ListOAuthClientsOutput,
  func: async ({ auth }) => {
    if (!auth) {
      return { clients: [], pendingDevices: [] }
    }
    const ctx = await (await auth()).$context
    const ids = pluginIds(ctx)
    if (!ids.includes('oauth-provider')) {
      return { clients: [], pendingDevices: [] }
    }
    const now = Date.now()
    const [clients, tokens] = await Promise.all([
      safeFindMany(ctx, {
        model: 'oauthClient',
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit: 2000,
      }),
      safeFindMany(ctx, {
        model: 'oauthAccessToken',
        select: ['clientId', 'createdAt', 'expiresAt', 'revoked'],
        limit: 200000,
      }),
    ])
    const owners = await usersById(
      ctx,
      clients.map((c) => c.userId)
    )
    const pendingRows = ids.includes('device-authorization')
      ? await safeFindMany(ctx, {
          model: 'deviceCode',
          where: [{ field: 'status', value: 'pending' }],
          limit: 500,
        })
      : []

    return {
      clients: clients.map((client) => {
        const mine = tokens.filter((t) => t.clientId === client.clientId)
        const last = mine.reduce(
          (max, t) => Math.max(max, new Date(t.createdAt).getTime() || 0),
          0
        )
        const owner = owners.get(client.userId)
        const credentialScopes = list(client.clientCredentialsScopes)
        return {
          id: client.id,
          clientId: client.clientId,
          name: client.name ?? client.clientId,
          uri: client.uri ?? undefined,
          icon: client.icon ?? undefined,
          grantTypes: list(client.grantTypes),
          scopes: list(client.scopes),
          clientCredentialsScopes: credentialScopes.length
            ? credentialScopes
            : undefined,
          owner: owner
            ? {
                id: owner.id,
                name: owner.name ?? undefined,
                email: owner.email,
              }
            : undefined,
          disabled: client.disabled === true,
          createdAt: toIso(client.createdAt) ?? new Date(0).toISOString(),
          secretSetAt: client.clientSecret
            ? (toIso(client.updatedAt) ?? toIso(client.createdAt))
            : undefined,
          lastTokenAt: last ? new Date(last).toISOString() : undefined,
          liveTokens: mine.filter(
            (t) => !t.revoked && new Date(t.expiresAt).getTime() > now
          ).length,
        }
      }),
      pendingDevices: pendingRows
        .filter((row) => new Date(row.expiresAt).getTime() > now)
        .map((row) => ({
          id: row.id,
          clientId: row.clientId ?? undefined,
          userCode: row.userCode,
          scope: row.scope ?? undefined,
          expiresAt: toIso(row.expiresAt) ?? new Date(0).toISOString(),
        })),
    }
  },
})
