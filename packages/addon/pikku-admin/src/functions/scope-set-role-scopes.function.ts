import { pikkuFunc } from '#pikku/addon/function'
import {
  assertRoleExists,
  assertScopesDeclared,
  requireScopeService,
} from '../lib/scope-checks.js'

export const scopeSetRoleScopes = pikkuFunc<
  { name: string; scopes: string[] },
  { success: boolean }
>({
  title: 'Set Role Scopes',
  description:
    'Replaces the scopes a role grants. Users holding it see the change on their next request — unless mapSession sets scopes itself, which is authoritative, and then the change never reaches them.',
  tags: ['admin:scopes'],
  expose: true,
  scopes: ['admin:scopes:manage'],
  func: async ({ scopeService }, { name, scopes }) => {
    requireScopeService(scopeService)
    await assertRoleExists(scopeService, name)
    await assertScopesDeclared(scopeService, scopes)
    await scopeService.setRoleScopes(name, scopes)
    return { success: true }
  },
})
