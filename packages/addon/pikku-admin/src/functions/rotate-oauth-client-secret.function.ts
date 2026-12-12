import { pikkuFunc } from '#pikku/addon/function'
import { rotateAuthOAuthClientSecret } from '@pikku/better-auth'
import { ClientRef, RotateSecretOutput } from '../lib/org.schemas.js'

export const rotateOAuthClientSecret = pikkuFunc({
  title: 'Rotate OAuth App Secret',
  description:
    "Gives an app a new secret, shown once; the old one stops working at the token endpoint. Goes through the oauth-provider plugin's own rotation as the app's owner, so the app needs an owner and the bearer plugin must be wired.",
  tags: ['admin:apps'],
  expose: true,
  scopes: ['admin:apps:manage'],
  input: ClientRef,
  output: RotateSecretOutput,
  func: async ({ auth }, input) => ({
    clientSecret: await rotateAuthOAuthClientSecret(auth, input.clientId),
  }),
})
