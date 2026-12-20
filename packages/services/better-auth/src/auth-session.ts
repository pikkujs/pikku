import { intersectScopes } from '@pikku/core/scope'
import { credentialAccount } from './service-account.js'
import { pikkuMiddleware } from '@pikku/core/middleware'
import type { CoreServices, CoreUserSession } from '@pikku/core/types'
import type {
  CorePikkuMiddleware,
  MiddlewarePriority,
} from '@pikku/core/middleware'
import type { ImpersonationOptions } from './auth-session-impersonation.js'
import { withResolvedScopes } from './auth-session-scopes.js'
import { mergeRelayedCookies } from './cross-site-cookies.js'
import {
  hasLiveSession,
  readSessionSecret,
  resolveAndSetSession,
} from './resolve-session.js'
import { scopesCookieCache } from './scopes-cookie.js'

/** The `{ user, session }` better-auth's `getSession` resolves. */
export type BetterAuthSessionResult = { user: any; session: any }

/**
 * The shape returned by the API Key plugin's `verifyApiKey` endpoint. `key`
 * carries the machine identity and its scope (`userId`, `metadata`,
 * `permissions`) — this is the channel scope rides on for the machine path,
 * because better-auth's `getSession()` returns only a bare mock session for an
 * API key and drops the metadata.
 */
type VerifiedApiKey = { valid: boolean; error: unknown; key: any }

/** Options for {@link betterAuthSession}. */
export type BetterAuthSessionOptions = {
  /**
   * Map a human/cookie/bearer session (from `getSession`) to the app session.
   * Receives the singleton `services` so callers can enrich the session from
   * their own data (e.g. look up org membership) instead of returning only
   * what better-auth knows. May be async. Mirrors `apiKey.mapKey`.
   */
  mapSession?: (
    result: BetterAuthSessionResult,
    services: CoreServices
  ) => CoreUserSession | Promise<CoreUserSession>
  /** Honour the impersonation header for callers allowed to; off when omitted. */
  impersonation?: ImpersonationOptions
  /**
   * Seconds a resolved scope snapshot, kept in a signed `pikku_scopes` cookie,
   * is trusted before the `ScopeService` is read again. Defaults to 0: read on
   * every request. Scopes that a `live` scope gates are always read fresh, and
   * scopes from `mapSession` are never replaced. Needs `secretId` to be set.
   */
  scopesTtlSeconds?: number
  /** Secret the scope snapshot cookie is signed with. Defaults to `BETTER_AUTH_SECRET`. */
  secretId?: string
  /**
   * Where this sits in the middleware order. The CLI generates its default-map
   * registration at `lowest` so an app's own registration (default `medium`)
   * resolves the session first and this one short-circuits.
   */
  priority?: MiddlewarePriority
  /**
   * Resolve machine (API key) callers statelessly. When the configured header
   * is present the middleware calls `verifyApiKey` and, if valid, maps the
   * verified key to the app session. Scope must be derived here (not from
   * `getSession`) — see {@link VerifiedApiKey}.
   */
  apiKey?: {
    /** Header carrying the raw API key. Defaults to `x-api-key`. */
    header?: string
    /**
     * Map a verified API key to the app session. Receives the singleton
     * services so callers can resolve current scope (e.g. look up the owning
     * resource row) rather than trusting only what is baked into the key.
     * Return `null`/`undefined` to reject the caller.
     *
     * Set `scopes` here to mint a *restricted* key: an explicit set (including
     * an empty one) is authoritative and is never widened back out to
     * everything the owning user holds. Leave it unset for a key that acts with
     * its owner's full rights.
     */
    mapKey: (
      key: any,
      services: CoreServices
    ) =>
      | CoreUserSession
      | null
      | undefined
      | Promise<CoreUserSession | null | undefined>
  }
}

/**
 * The stateful better-auth session middleware: resolves the session through
 * `services.auth().api.getSession`, so it sees a revoked session on the next
 * request — and bundles the better-auth server wherever it runs. See
 * {@link betterAuthStatelessSession} and {@link betterAuthStoreSession} for the
 * lean alternatives.
 *
 * Stands down when an earlier middleware already set a session or when
 * `services.auth` is absent (an addon's scope). A failing `getSession` throws
 * rather than serving the request anonymously.
 *
 * @example snippet: betterAuthSessionMiddleware
 */
export const betterAuthSession = (
  options: BetterAuthSessionOptions = {}
): CorePikkuMiddleware => {
  const {
    mapSession,
    apiKey,
    impersonation,
    priority,
    scopesTtlSeconds = 0,
    secretId = 'BETTER_AUTH_SECRET',
  } = options
  const apiKeyHeader = apiKey?.header ?? 'x-api-key'

  return pikkuMiddleware({
    priority,
    func: async (services, wire, next) => {
      const { http, setInitialSession } = wire
      if (
        !http?.request ||
        !setInitialSession ||
        (await hasLiveSession(wire))
      ) {
        return next()
      }
      // See `a-session-middleware-stands-down-where-it-cannot-authenticate.md`.
      const getAuth = services.auth
      if (typeof getAuth !== 'function') {
        return next()
      }
      // Capture the narrowed request so deferred closures (the impersonation
      // header reader below) keep the non-null type.
      const request = http.request

      // --- Machine path: stateless API key resolution -----------------------
      // Handled before getSession because getSession would otherwise return a
      // metadata-less mock session for the same key, masking the scoped one.
      if (apiKey) {
        const rawKey = request.header(apiKeyHeader)
        if (rawKey) {
          // Only key verification is caught here: an unusable key is an
          // ordinary "not authenticated", not an outage. Scope resolution sits
          // outside so a scope-store failure surfaces as an error rather than
          // silently serving the request anonymously.
          let mapped: CoreUserSession | null | undefined
          try {
            const auth = await getAuth()
            const verified = (await auth.api.verifyApiKey({
              body: { key: rawKey },
            })) as VerifiedApiKey | null

            if (verified?.valid && verified.key) {
              const key = verified.key
              const id = key.referenceId ?? key.userId
              const account = id
                ? await credentialAccount(auth, services.scopeService, id)
                : undefined
              const session = await apiKey.mapKey(key, services)
              if (account) {
                const cap = key.permissions?.pikku
                if (
                  account.apiKeys &&
                  session &&
                  session.userId === id &&
                  Array.isArray(cap) &&
                  cap.every((s: unknown) => typeof s === 'string')
                ) {
                  const scopes = intersectScopes(account.scopes, cap)
                  mapped = {
                    ...(session.readonly ? { readonly: true } : {}),
                    userId: id,
                    serviceAccount: account.name,
                    scopes: session.scopes
                      ? intersectScopes(scopes, session.scopes)
                      : scopes,
                  }
                }
              } else mapped = session
            }
          } catch (e: any) {
            services.logger?.warn(
              `better-auth api-key verify failed: ${e?.message}`
            )
          }
          if (mapped) {
            await setInitialSession(await withResolvedScopes(mapped, services))
          }
          // The api-key header is authoritative for this request — never fall
          // through to getSession (a bare mock session would shadow our scope).
          return next()
        }
      }

      // --- Human path: cookie / bearer session ------------------------------
      // Read the session in its own try: a genuine getSession failure (DB down,
      // bad secret) must surface, not silently degrade to anonymous. The normal
      // "not logged in" path returns null here — it does not throw.
      let result: BetterAuthSessionResult | null
      try {
        const auth = await getAuth()
        // getSession only needs the request headers — build them directly
        // instead of going through toWebRequest(), which (for a POST) would
        // otherwise read the single-use request body just to discard it,
        // starving the route handler that actually needs it.
        result = (await auth.api.getSession({
          headers: mergeRelayedCookies(new Headers(request.headers())),
        })) as BetterAuthSessionResult | null
      } catch (e: any) {
        services.logger?.error(
          `better-auth getSession failed: ${e?.message ?? e}`
        )
        throw e
      }

      if (result?.user) {
        // The secret is read inside the cache, only once a snapshot is
        // actually read or written, so a request that never needs the cache
        // (mapped scopes, no scope service) does not depend on the secret store.
        const scopesCache =
          scopesTtlSeconds > 0
            ? scopesCookieCache({
                ttlSeconds: scopesTtlSeconds,
                secret: () =>
                  readSessionSecret(services, secretId, 'betterAuthSession'),
                cookieHeader: mergeRelayedCookies(
                  new Headers(request.headers())
                ).get('cookie'),
                response: http.response,
              })
            : undefined
        await resolveAndSetSession({
          result,
          services,
          getHeader: (name) => request.header(name),
          setInitialSession,
          mapSession,
          impersonation,
          scopesCache,
        })
      }

      return next()
    },
  })
}
