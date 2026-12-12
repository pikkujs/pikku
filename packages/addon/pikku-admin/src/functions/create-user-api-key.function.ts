import { pikkuFunc } from '#pikku/addon/function'
import { verifyScopes } from '@pikku/core/scope'
import { createAuthUserApiKey } from '@pikku/better-auth'
import {
  CreateUserApiKeyInput,
  CreateUserApiKeyOutput,
} from '../lib/user.schemas.js'

export const createUserApiKey = pikkuFunc({
  title: 'Create API Key',
  description:
    "Creates an API key owned by a user. The key itself is returned once and cannot be read back. A key acts as its owner, so this is for machine users and the caller's own account; a key for anyone else also needs admin:scopes:manage. Requires the api-key plugin.",
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:keys'],
  input: CreateUserApiKeyInput,
  output: CreateUserApiKeyOutput,
  func: async ({ auth }, { userId, name, expiresInDays }, { session }) => {
    if (userId !== session?.userId) {
      const ctx = auth ? await (await auth()).$context : undefined
      const owner = await ctx?.internalAdapter.findUserById(userId)
      // A key is its owner's identity: only a machine user's may be made without more rights.
      if (owner?.machineUser !== true) {
        verifyScopes(['admin:scopes:manage'], session)
      }
    }
    return await createAuthUserApiKey(auth, { userId, name, expiresInDays })
  },
})
