import { pikkuFunc } from '#pikku/addon/function'
import { verifyScopes } from '@pikku/core/scope'
import { BadRequestError, NotImplementedError } from '@pikku/core/errors'
import { createAuthMachineUser, deleteAuthUser } from '@pikku/better-auth'
import {
  CreateUserOutput,
  CreateMachineUserInput,
} from '../lib/user.schemas.js'

export const createMachineUser = pikkuFunc({
  title: 'Create Machine User',
  description:
    'Creates a machine user: an account for a program, owned by a person. It has no password and no sessions, and its address cannot receive mail; give it API keys to get in. Giving it roles also needs admin:scopes:manage, and every role must exist. Requires the pikkuMachineUser() plugin.',
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:machine'],
  input: CreateMachineUserInput,
  output: CreateUserOutput,
  func: async (
    { auth, scopeService },
    { name, username, ownerId, roles },
    { session }
  ) => {
    const wanted = [...new Set(roles ?? [])]
    if (wanted.length) {
      // Granting roles is the scope manager's decision, not the machine-user maker's.
      verifyScopes(['admin:scopes:manage'], session)
      if (!scopeService) {
        throw new NotImplementedError(
          "This app has no scope service, so roles can't be granted"
        )
      }
      const known = new Set((await scopeService.listRoles()).map((r) => r.name))
      const unknown = wanted.filter((role) => !known.has(role))
      if (unknown.length) {
        throw new BadRequestError(`Unknown role: ${unknown.join(', ')}`)
      }
    }
    const userId = await createAuthMachineUser(auth, {
      name,
      username,
      ownerId,
    })
    const granted: string[] = []
    try {
      for (const role of wanted) {
        await scopeService!.addUserToRole(userId, role, session?.userId)
        granted.push(role)
      }
    } catch (error) {
      // No half-made account: take the grants back, then the user.
      for (const role of granted) {
        await scopeService!
          .removeUserFromRole(userId, role)
          .catch(() => undefined)
      }
      await deleteAuthUser(auth, userId).catch(() => undefined)
      throw error
    }
    return { userId }
  },
})
