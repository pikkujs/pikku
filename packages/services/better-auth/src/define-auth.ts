import type { CoreSingletonServices } from '@pikku/core/types'
import type { AuthInstance } from '@pikku/core/types'
import { pikkuState } from '@pikku/core/state'
import { applyStatelessCookieCacheDefault } from './stateless-cookie-default.js'
import { MACHINE_USER_PLUGIN_ID } from './machine-user-plugin.js'
import { credentialAccount, resolveServiceAccount } from './service-account.js'
import { applyOAuthProxy } from './oauth-proxy.js'

/**
 * better-auth's instance as pikku sees it. `$context` is what credential
 * unlinking needs, since better-auth exposes no session-free way to remove an
 * account row.
 */
export interface BetterAuthInstance extends AuthInstance {
  /**
   * The options the instance was built with. Read by the wrappers
   * `pikkuBetterAuth` applies, and by the auth handler for `basePath`.
   */
  options?: Record<string, any>
}

import { PIKKU_BETTER_AUTH } from './constants.js'
export { PIKKU_BETTER_AUTH }

/** Builds the app's better-auth instance from its singleton services. */
export type PikkuBetterAuthFactory<
  I extends BetterAuthInstance = BetterAuthInstance,
  S extends CoreSingletonServices = CoreSingletonServices,
> = (services: S) => I | Promise<I>

/**
 * Declares the app's better-auth instance. The CLI reads the call off the
 * AST to generate the auth route, the session middleware and the secrets; at
 * runtime the factory runs once, when singleton services are built, and its
 * instance becomes `services.auth`.
 *
 * The returned factory applies the OAuth proxy when the stage configures one,
 * and gives a stateless app's unset `session.cookieCache.maxAge` a usable
 * default. Export exactly one per project.
 *
 * To invite someone from a function, see `createAuthUser` and
 * `sendAuthUserSignInLink`: create or find the user, then mail them a
 * link through the `magicLink()` plugin's own `sendMagicLink`.
 *
 * @example snippet: betterAuthConfig
 * @example snippet: betterAuthInvite
 */
export const pikkuBetterAuth = <
  I extends BetterAuthInstance,
  S extends CoreSingletonServices = CoreSingletonServices,
>(
  factory: PikkuBetterAuthFactory<I, S>
): PikkuBetterAuthFactory<I, S> => {
  /*
   * The instance is handed back through a wrapper so pikku gets one look at it
   * before anything uses it — see `applyStatelessCookieCacheDefault`, which gives
   * the session cookie a usable lifetime when the app left it unset and the
   * stateless middleware is the thing authenticating requests.
   *
   * Only the RUNTIME is wrapped. The CLI reads `pikkuBetterAuth(async ({ ... }) =>
   * ...)` off the app's own AST — the destructured services, the inner
   * `betterAuth({ ... })` call, its providers and `session.cookieCache` — so
   * inspection is untouched by anything that happens here.
   *
   * Returning a promise is safe: every consumer already treats the factory's
   * result as one (`services.auth()` resolves it lazily and caches it).
   */
  const wrapped: PikkuBetterAuthFactory<I, S> = async (services) => {
    const built = await factory(services)
    const instance = await applyOAuthProxy(built, services)
    await applyStatelessCookieCacheDefault(instance, services)
    if (
      !instance.resolveServiceAccount &&
      instance.options?.plugins?.some(
        (p: { id?: string } | undefined) => p?.id === MACHINE_USER_PLUGIN_ID
      )
    ) {
      Object.defineProperty(instance, 'resolveServiceAccount', {
        value: (
          account: string | { userId: string },
          compiledRoles?: readonly string[]
        ) =>
          typeof account === 'string'
            ? resolveServiceAccount(
                instance,
                account,
                services.scopeService,
                compiledRoles
              )
            : credentialAccount(
                instance,
                services.scopeService,
                account.userId,
                compiledRoles
              ),
      })
    }
    return instance
  }

  Object.defineProperty(wrapped, PIKKU_BETTER_AUTH, {
    value: true,
    enumerable: false,
  })
  /* The app's own function, for anything reaching for `.toString()` or the name. */
  Object.defineProperty(wrapped, 'pikkuSourceFactory', {
    value: factory,
    enumerable: false,
  })
  // State holds the factory under the base services type; the app's own `S`
  // is what pikkuServices actually hands it.
  pikkuState(
    null,
    'package',
    'authFactory',
    wrapped as (services: CoreSingletonServices) => Promise<I>
  )
  return wrapped
}
