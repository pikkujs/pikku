import { pikkuFunc } from '#pikku/addon/function'
import { revokeAuthOAuthClientTokens } from '@pikku/better-auth'
import { ClientRef, RevokeTokensOutput } from '../lib/org.schemas.js'

export const revokeOAuthClientTokens = pikkuFunc({
  title: 'Revoke OAuth App Tokens',
  description:
    'Revokes every live access and refresh token of an app. Returns how many were live.',
  tags: ['admin:apps'],
  expose: true,
  scopes: ['admin:apps:manage'],
  input: ClientRef,
  output: RevokeTokensOutput,
  func: async ({ auth }, input) => ({
    revoked: await revokeAuthOAuthClientTokens(auth, input.clientId),
  }),
})
