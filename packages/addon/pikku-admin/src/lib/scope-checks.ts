import { BadRequestError, NotImplementedError } from '@pikku/core/errors'

type Scopes = {
  listRoles: () => Promise<Array<{ name: string; declared?: boolean }>>
  listScopes: () => Promise<Array<{ id: string; declared?: boolean }>>
}

export const requireScopeService = <T>(scopeService: T | undefined): T => {
  if (!scopeService) {
    throw new NotImplementedError(
      "This app has no scope service, so roles and scopes can't be managed"
    )
  }
  return scopeService
}

/**
 * A role the scope service offers for new grants. Checked here because the
 * database refuses an unknown one with a foreign key error, which a caller
 * sees as a 500.
 */
export const assertRoleExists = async (scopeService: Scopes, role: string) => {
  const roles = await scopeService.listRoles()
  if (!roles.some((r) => r.name === role && r.declared !== false)) {
    throw new BadRequestError(`Unknown role: ${role}`)
  }
}

/** Scopes that are in the vocabulary the app declares. */
export const assertScopesDeclared = async (
  scopeService: Scopes,
  scopes: string[]
) => {
  const known = new Set(
    (await scopeService.listScopes())
      .filter((s) => s.declared !== false)
      .map((s) => s.id)
  )
  const unknown = scopes.filter((scope) => !known.has(scope))
  if (unknown.length) {
    throw new BadRequestError(`Unknown scope: ${unknown.join(', ')}`)
  }
}
