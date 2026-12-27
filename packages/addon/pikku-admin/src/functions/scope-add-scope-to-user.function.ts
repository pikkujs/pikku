import { pikkuFunc } from '#pikku/addon/function'
import {
  assertScopesDeclared,
  requireScopeService,
} from '../lib/scope-checks.js'

export const scopeAddScopeToUser = pikkuFunc<
  { userId: string; scope: string },
  { success: boolean }
>({
  title: 'Grant Scope',
  description:
    'Grants a scope directly to a user, outside of any role. Takes effect on their next request, with no re-login — unless mapSession sets scopes itself, which is authoritative, and then this grant never applies.',
  tags: ['admin:scopes'],
  expose: true,
  scopes: ['admin:scopes:manage'],
  func: async ({ scopeService }, { userId, scope }, { session }) => {
    requireScopeService(scopeService)
    await assertScopesDeclared(scopeService, [scope])
    await scopeService.addScopeToUser(userId, scope, session?.userId)
    return { success: true }
  },
})
