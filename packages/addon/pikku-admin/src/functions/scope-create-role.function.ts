import { pikkuFunc } from '#pikku/addon/function'
import { ConflictError } from '@pikku/core/errors'
import {
  assertScopesDeclared,
  requireScopeService,
} from '../lib/scope-checks.js'

export const scopeCreateRole = pikkuFunc<
  { name: string; description?: string; scopes: string[] },
  { success: boolean }
>({
  title: 'Create Role',
  description: 'Creates a role granting the given scopes.',
  tags: ['admin:scopes'],
  expose: true,
  scopes: ['admin:scopes:manage'],
  func: async ({ scopeService }, { name, description, scopes }) => {
    requireScopeService(scopeService)
    // The database would refuse an undeclared scope with a foreign key error,
    // which a caller sees as a 500, so the vocabulary is checked here first.
    await assertScopesDeclared(scopeService, scopes ?? [])
    if ((await scopeService.listRoles()).some((r) => r.name === name)) {
      throw new ConflictError(`A role named ${name} already exists`)
    }
    await scopeService.createRole({ name, description, scopes })
    return { success: true }
  },
})
