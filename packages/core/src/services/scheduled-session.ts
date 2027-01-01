import type {
  CoreSingletonServices,
  CoreUserSession,
} from '../types/core.types.js'
import { MissingSessionError } from '../errors/errors.js'
import { hasSessionIdentity } from './user-session-service.js'
import { pikkuState } from '../pikku-state.js'

/** A schedule selects a name once. Durable work resolves the same stage user by id. */
export async function scheduledSession(
  services: CoreSingletonServices,
  schedule: string | (() => Promise<string>),
  owner: string | { userId: string }
): Promise<CoreUserSession | undefined> {
  const schedules = pikkuState(null, 'scheduler', 'meta')
  const known = typeof schedule === 'string' ? schedules[schedule] : undefined
  const provider = await services.auth?.()
  const identity = await provider?.resolveServiceAccount?.(
    owner,
    known?.serviceAccountRoles
  )
  if (!identity) {
    if (typeof owner !== 'string' && !known?.serviceAccount) return
    throw new MissingSessionError('Missing scheduled service account')
  }
  const name = typeof schedule === 'string' ? schedule : await schedule()
  const meta = schedules[name]
  if (
    !hasSessionIdentity(identity) ||
    (typeof owner === 'string'
      ? identity.name !== owner
      : identity.userId !== owner.userId) ||
    !identity.schedules.includes(name) ||
    (meta &&
      (meta.serviceAccount !== identity.name ||
        !identity.roles.every((role) =>
          meta.serviceAccountRoles?.includes(role)
        )))
  )
    throw new MissingSessionError(
      `Inactive service account binding for '${name}'`
    )
  if (!identity.roles.length)
    throw new MissingSessionError(
      `No active role for service account '${identity.name}'`
    )
  return {
    userId: identity.userId,
    serviceAccount: identity.name,
    scopes: identity.scopes,
  }
}
