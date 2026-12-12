import { NotImplementedError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import { createAuthMachineUser } from '@pikku/better-auth'
import {
  CreateUserOutput,
  CreateMachineUserInput,
} from '../lib/user.schemas.js'

export const createMachineUser = pikkuFunc({
  title: 'Create Machine User',
  description:
    'Creates a machine user: an account for a program, owned by a person. It has no password and no sessions, and its address cannot receive mail; give it API keys to get in. Roles are granted through the scope service. Requires the pikkuMachineUser() plugin.',
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:machine'],
  input: CreateMachineUserInput,
  output: CreateUserOutput,
  func: async ({ auth, scopeService }, { name, username, ownerId, roles }) => {
    if (roles?.length && !scopeService) {
      throw new NotImplementedError(
        "This app has no scope service, so roles can't be granted"
      )
    }
    const userId = await createAuthMachineUser(auth, {
      name,
      username,
      ownerId,
    })
    for (const role of roles ?? []) {
      await scopeService!.addUserToRole(userId, role)
    }
    return { userId }
  },
})
