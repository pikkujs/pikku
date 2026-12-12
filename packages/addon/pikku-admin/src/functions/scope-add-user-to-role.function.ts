import { pikkuFunc } from '#pikku/addon/function'
import { assertRoleExists, requireScopeService } from '../lib/scope-checks.js'

export const scopeAddUserToRole = pikkuFunc<
  { userId: string; role: string },
  { success: boolean }
>({
  title: 'Grant Role',
  description:
    'Grants a role to a user. Takes effect on their next request, with no re-login — unless mapSession sets scopes itself, which is authoritative, and then this grant never applies.',
  tags: ['admin:scopes'],
  expose: true,
  scopes: ['admin:scopes:manage'],
  func: async ({ scopeService }, { userId, role }, { session }) => {
    requireScopeService(scopeService)
    await assertRoleExists(scopeService, role)
    await scopeService.addUserToRole(userId, role, session?.userId)
    return { success: true }
  },
})
