import type {
  CoreSingletonServices,
  CoreUserSession,
  PikkuRawWire,
} from '../types/core.types.js'
import { intersectScopes } from '../scopes.js'
import { MissingSessionError } from '../errors/errors.js'

export const automationSession = async (
  services: CoreSingletonServices,
  { account, schedule }: NonNullable<PikkuRawWire['automation']>,
  owner?: string,
  compiledRoles?: readonly string[]
): Promise<CoreUserSession> => {
  const provider = await services.auth?.()
  const scopeService = services.scopeService
  if (
    !account ||
    !schedule ||
    !scopeService ||
    !provider?.resolveServiceAccount
  )
    throw new MissingSessionError(
      `Service account '${account}' cannot be resolved for '${schedule}'`
    )
  const identity = await provider.resolveServiceAccount(account)
  const { userId } = identity
  if (
    !userId ||
    (owner !== undefined && owner !== userId) ||
    !identity.schedules.includes(schedule)
  )
    throw new MissingSessionError(
      `Inactive service account binding for '${schedule}'`
    )
  const [roles, assigned, grants] = await Promise.all([
    scopeService.listRoles(),
    scopeService.listUserRoles(userId),
    scopeService.resolveScopes(userId),
  ])
  const active = identity.roles.filter(
    (role) =>
      assigned.includes(role) &&
      (!compiledRoles || compiledRoles.includes(role))
  )
  if (!active.length)
    throw new MissingSessionError(
      `No active role for service account '${account}'`
    )
  const ceiling = active.flatMap((name) => {
    const role = roles.find(
      (r) => r.name === name && r.system && r.declared !== false
    )
    if (!role)
      throw new MissingSessionError(`Inactive service account role '${name}'`)
    return role.scopes
  })
  return {
    userId,
    serviceAccount: account,
    scopes: intersectScopes(grants, ceiling),
  }
}
