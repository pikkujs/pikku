import type { CoreUserSession } from './types/core.types.js'
import { MissingScopeError } from './errors/errors.js'
import type { ScopeService } from './services/scope-service.js'

const SEPARATOR = ':'
const WILDCARD = '*'

/**
 * Every grant that would satisfy `scope`: the scope itself, a wildcard
 * directly beneath it, a wildcard at each ancestor level, and each plain
 * ancestor id.
 */
const satisfyingGrants = (scope: string): string[] => {
  const segments = scope.split(SEPARATOR)
  const grants = [scope, `${scope}${SEPARATOR}${WILDCARD}`]
  for (let i = 0; i < segments.length; i++) {
    grants.push([...segments.slice(0, i), WILDCARD].join(SEPARATOR))
  }
  for (let i = 1; i < segments.length; i++) {
    grants.push(segments.slice(0, i).join(SEPARATOR))
  }
  return grants
}

const holds = (held: ReadonlySet<string>, scope: string): boolean =>
  satisfyingGrants(scope).some((grant) => held.has(grant))

/** The first required scope `held` does not satisfy, or `null`. Fails closed. */
const firstUnsatisfied = (
  required: readonly string[] | undefined,
  held: Iterable<string> | undefined
): string | null => {
  if (!required || required.length === 0) {
    return null
  }

  const grants = new Set(held ?? [])
  for (const scope of required) {
    if (!holds(grants, scope)) {
      return scope
    }
  }
  return null
}

/**
 * The non-throwing counterpart to {@link verifyScopes}, for deciding rather
 * than enforcing. Fails closed; an empty `required` is satisfied by anything.
 *
 * @example snippet: hasScopes
 */
export const hasScopes = (
  required: readonly string[] | undefined,
  held: Iterable<string> | undefined
): boolean => firstUnsatisfied(required, held) === null

/**
 * True when `held` satisfies AT LEAST ONE of `candidates`, with the same
 * parent/wildcard rules as {@link hasScopes}.
 *
 * The OR counterpart to {@link hasScopes}, for a feature flag's `anyOf`: a flag
 * usually reveals one entry point several roles can reach, so requiring all of
 * them would hide it from everyone who can actually use it. Fails closed — an
 * empty or absent `candidates` is satisfied by nothing, because "any of
 * nothing" has no member that could hold.
 */
export const hasAnyScope = (
  candidates: readonly string[] | undefined,
  held: Iterable<string> | undefined
): boolean => {
  if (!candidates || candidates.length === 0) {
    return false
  }
  const grants = new Set(held ?? [])
  return candidates.some((scope) => holds(grants, scope))
}

/**
 * Throws {@link MissingScopeError} naming the first scope the session does not
 * hold. Fails closed: no session, or a session without `scopes`, satisfies
 * nothing.
 */
export const verifyScopes = (
  required: readonly string[] | undefined,
  session: CoreUserSession | undefined
): void => {
  const missing = firstUnsatisfied(required, session?.scopes)
  if (missing !== null) {
    throw new MissingScopeError(missing)
  }
}

/**
 * The scopes both `held` and `cap` grant, by the same parent and wildcard rules
 * as {@link hasScopes}. Where one side is broader, the narrower grant is kept:
 * a holder of `invoices:*` capped to `invoices:read` ends with `invoices:read`,
 * and a holder of `invoices:read` capped to `invoices:*` keeps `invoices:read`.
 * Fails closed: nothing held, or an empty cap, yields nothing.
 */
export const intersectScopes = (
  held: Iterable<string> | undefined,
  cap: Iterable<string> | undefined
): string[] => {
  const heldSet = new Set(held ?? [])
  const capSet = new Set(cap ?? [])
  const result = new Set<string>()
  for (const scope of heldSet) {
    if (holds(capSet, scope)) {
      result.add(scope)
    }
  }
  for (const scope of capSet) {
    if (holds(heldSet, scope)) {
      result.add(scope)
    }
  }
  return [...result]
}

// Only the scoped session view carries the request's role. Keep it out
// of cookies, stored sessions, and other requests by the same user.
// knowledge: decisions/security/an-addon-header-can-only-narrow-the-session.md
const scopeCaps = new WeakMap<CoreUserSession, readonly string[]>()

/** Retain the role separately so a later refresh can pick up new grants within it. */
export const withScopeCap = (
  session: CoreUserSession,
  role: readonly string[]
): CoreUserSession => {
  const prior = scopeCaps.get(session)
  const cap = prior ? intersectScopes(prior, role) : [...role]
  const view = { ...session, scopes: intersectScopes(session.scopes, cap) }
  scopeCaps.set(view, cap)
  return view
}

/**
 * The session with its scopes re-read from the {@link ScopeService}, for a
 * function that requires a live scope. Only a resolved snapshot (one stamped
 * with `scopesResolvedAt`) is replaced: scopes a `mapSession`/`mapKey` set
 * deliberately carry no stamp and stay authoritative. Without a service or a
 * `userId` there is nothing to re-read, so the session is returned unchanged.
 */
export const withLiveScopes = async (
  session: CoreUserSession | undefined,
  scopeService: Pick<ScopeService, 'resolveScopes'> | undefined
): Promise<CoreUserSession | undefined> => {
  if (
    !session?.userId ||
    session.scopesResolvedAt === undefined ||
    !scopeService
  ) {
    return session
  }
  const grants = await scopeService.resolveScopes(session.userId)
  const cap = scopeCaps.get(session)
  const refreshed = {
    ...session,
    scopes: cap ? intersectScopes(grants, cap) : grants,
    scopesResolvedAt: Date.now(),
  }
  if (cap) scopeCaps.set(refreshed, cap)
  return refreshed
}
