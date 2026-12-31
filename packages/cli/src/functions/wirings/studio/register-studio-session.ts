import { timingSafeEqual } from 'node:crypto'
import { addGlobalMiddleware, pikkuMiddleware } from '@pikku/core/middleware'
import { pikkuState } from '@pikku/core/state'

export const STUDIO_HEADER = 'x-pikku-studio'

export const STUDIO_SESSION = {
  userId: 'studio',
  scopes: ['admin', 'pikku:otlp:runs'],
}

/**
 * The root of every scope the functions of a wired addon require, so the Studio
 * session can use the addons the project wires. Never the wildcard, nor
 * `messaging`: its whole root would also let Studio send (`messagingScopes`).
 */
const wiredAddonScopeRoots = () => {
  const roots = new Set<string>()
  for (const addon of pikkuState(null, 'addons', 'packages').values()) {
    if (addon.remote) continue
    const meta = pikkuState(addon.package, 'function', 'meta')
    for (const { scopes } of Object.values(meta)) {
      for (const scope of scopes ?? []) {
        const root = scope.split(':')[0]
        if (root && root !== '*' && root !== 'messaging') roots.add(root)
      }
    }
  }
  return roots
}

/**
 * `collections` when the project has collections: only the functions `pikku all`
 * generates from `db/collections.ts` require a scope under that root.
 */
const collectionScopeRoots = () =>
  Object.values(pikkuState(null, 'function', 'meta')).some(({ scopes }) =>
    scopes?.some((scope) => scope.startsWith('collections:'))
  )
    ? ['collections']
    : []

/** What Studio's messaging screen does: not sending a message, nor settling an unsure one. */
const MESSAGING_SCOPES = {
  listMessageDeliveries: 'messaging:read',
  configureMessaging: 'messaging:configure',
  retryMessageDelivery: 'messaging:retry',
}

/**
 * Those of `MESSAGING_SCOPES` whose function, by the name the messaging scaffold
 * gives it, the project has. Any other function requiring such a scope grants nothing.
 */
const messagingScopes = () => {
  const meta = pikkuState(null, 'function', 'meta')
  return Object.entries(MESSAGING_SCOPES)
    .filter(([name, scope]) => meta[name]?.scopes?.includes(scope))
    .map(([, scope]) => scope)
}

const matches = (presented: string, token: string) => {
  const a = Buffer.from(presented)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

export const studioSession = (token: string) =>
  pikkuMiddleware(
    async (_services, { http, session, setInitialSession }, next) => {
      const presented = http?.request?.header(STUDIO_HEADER)
      if (
        !session &&
        setInitialSession &&
        typeof presented === 'string' &&
        matches(presented, token)
      ) {
        setInitialSession({
          ...STUDIO_SESSION,
          scopes: [
            ...new Set([
              ...STUDIO_SESSION.scopes,
              ...wiredAddonScopeRoots(),
              ...collectionScopeRoots(),
              ...messagingScopes(),
            ]),
          ],
        })
      }
      return next()
    }
  )

export const registerStudioSession = (
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  token: string | undefined = process.env.PIKKU_STUDIO_TOKEN
) => {
  if (!token || token.length < 32) return false
  addGlobalMiddleware([studioSession(token)])
  return true
}
