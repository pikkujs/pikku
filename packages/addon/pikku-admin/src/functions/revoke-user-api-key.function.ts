import { pikkuFunc } from '#pikku/addon/function'
import { revokeAuthUserApiKey } from '@pikku/better-auth'
import { RevokeUserApiKeyInput, Success } from '../lib/user.schemas.js'

export const revokeUserApiKey = pikkuFunc({
  title: 'Revoke API Key',
  description:
    "Deletes one of a user's API keys. The key must be theirs. Requires the api-key plugin.",
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:keys'],
  input: RevokeUserApiKeyInput,
  output: Success,
  func: async ({ auth }, { userId, keyId }) => {
    await revokeAuthUserApiKey(auth, { userId, keyId })
    return { success: true }
  },
})
