import type {
  CoreSingletonServices,
  CoreUserSession,
  PikkuRawWire,
} from '../types/core.types.js'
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
  const identity = await provider.resolveServiceAccount(account, compiledRoles)
  const { userId } = identity
  if (
    !userId ||
    (owner !== undefined && owner !== userId) ||
    !identity.schedules.includes(schedule)
  )
    throw new MissingSessionError(
      `Inactive service account binding for '${schedule}'`
    )
  if (!identity.roles.length)
    throw new MissingSessionError(
      `No active role for service account '${account}'`
    )
  return { userId, serviceAccount: account, scopes: identity.scopes }
}
