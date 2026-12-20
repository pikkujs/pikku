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
    "Creates an API key owned by a user. The key itself is returned once and cannot be read back. A key acts as its owner, so without admin:scopes:manage this is only for the caller's own account or a machine user that holds no roles and no direct scopes. Requires the api-key plugin.",
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:keys'],
  input: CreateUserApiKeyInput,
  output: CreateUserApiKeyOutput,
  func: async (
    { auth, scopeService },
    { userId, name, expiresInDays, scopes: keyScopes },
    { session }
  ) => {
    if (userId !== session?.userId) {
      const ctx = auth ? await (await auth()).$context : undefined
      const owner = await ctx?.internalAdapter.findUserById(userId)
      let harmless = false
      if (owner?.machineUser === true && !owner.serviceAccountName) {
        if (scopeService) {
          // A key is its owner's identity: a machine user is only safe to
          // mint one for while there is nothing to escalate to.
          const [roles, scopes] = await Promise.all([
            scopeService.listUserRoles(userId),
            scopeService.listUserScopes(userId),
          ])
          harmless = roles.length === 0 && scopes.length === 0
        }
      }
      if (!harmless) {
        verifyScopes(['admin:scopes:manage'], session)
      }
    }
    return await createAuthUserApiKey(
      auth,
      { userId, name, expiresInDays, scopes: keyScopes },
      scopeService
    )
  },
})
