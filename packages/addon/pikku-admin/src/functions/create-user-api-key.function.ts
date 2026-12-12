import { pikkuFunc } from '#pikku/addon/function'
import { createAuthUserApiKey } from '@pikku/better-auth'
import {
  CreateUserApiKeyInput,
  CreateUserApiKeyOutput,
} from '../lib/user.schemas.js'

export const createUserApiKey = pikkuFunc({
  title: 'Create API Key',
  description:
    'Creates an API key owned by a user. The key itself is returned once and cannot be read back. Requires the api-key plugin.',
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:keys'],
  input: CreateUserApiKeyInput,
  output: CreateUserApiKeyOutput,
  func: async ({ auth }, { userId, name, expiresInDays }) =>
    await createAuthUserApiKey(auth, { userId, name, expiresInDays }),
})
