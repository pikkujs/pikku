import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { oAuthProxy } from 'better-auth/plugins'
import type { CoreSingletonServices } from '@pikku/core/types'
import type { BetterAuthInstance } from './define-auth.js'
import { isSecretForbidden, isSecretNotFound } from './secret-not-found.js'
import {
  OAUTH_PROXY_SECRET_ID,
  OAUTH_PROXY_URL_VARIABLE,
  OAUTH_PROXY_KEY_ID_VARIABLE,
  OAUTH_PROXY_PROVIDERS_VARIABLE,
  OAUTH_PROXY_PLACEHOLDER_CLIENT_SECRET,
} from './oauth-proxy-constants.js'
export {
  OAUTH_PROXY_SECRET_ID,
  OAUTH_PROXY_URL_VARIABLE,
  OAUTH_PROXY_KEY_ID_VARIABLE,
  OAUTH_PROXY_PROVIDERS_VARIABLE,
  OAUTH_PROXY_PROVIDER_IDS,
  OAUTH_PROXY_PLACEHOLDER_CLIENT_SECRET,
} from './oauth-proxy-constants.js'

type ProxyServices = Pick<CoreSingletonServices, 'logger'> & {
  secrets?: { getSecret(id: string): Promise<{ reveal(): unknown }> }
  variables?: {
    get(
      id: string
    ): Promise<string | undefined | null> | string | undefined | null
  }
}

/** A stage's resolved OAuth proxy configuration. */
export interface OAuthProxyConfig {
  productionURL: string
  secret: string
  keyId: string | undefined
  /** The providers the host routes through the proxy, if the app configures them. */
  providers: string[]
}

const readSecret = async (
  services: ProxyServices,
  id: string
): Promise<unknown> => {
  try {
    return (await services.secrets?.getSecret(id))?.reveal()
  } catch (error) {
    if (isSecretNotFound(error) || isSecretForbidden(error)) return undefined
    throw error
  }
}

const readVariable = async (
  services: ProxyServices,
  id: string
): Promise<string | undefined> => {
  return (await services.variables?.get(id)) || undefined
}

const parseProviders = (raw: string): string[] =>
  raw
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean)

/**
 * Reads the proxy configuration a host injects into the stage, or null when none
 * of it is present. All-or-nothing: a stage with some of it set is a broken
 * deploy, and a sign-in button that silently does nothing is worse than a boot
 * failure that names what is missing.
 *
 * The URL and provider variables are what say the proxy is on. The secret is not
 * a signal: schema tooling answers every secret read with a made-up value, so a
 * secret alone must not read as a half-configured proxy.
 */
export const resolveOAuthProxyConfig = async (
  services: ProxyServices
): Promise<OAuthProxyConfig | null> => {
  const secret = await readSecret(services, OAUTH_PROXY_SECRET_ID)
  const productionURL = await readVariable(services, OAUTH_PROXY_URL_VARIABLE)
  const providerList = await readVariable(
    services,
    OAUTH_PROXY_PROVIDERS_VARIABLE
  )
  const keyId = await readVariable(services, OAUTH_PROXY_KEY_ID_VARIABLE)

  if (!productionURL && !providerList) return null
  if (providerList?.trim().toLowerCase() === 'none') return null

  const missing = [
    typeof secret === 'string' && secret ? null : OAUTH_PROXY_SECRET_ID,
    productionURL ? null : OAUTH_PROXY_URL_VARIABLE,
    providerList ? null : OAUTH_PROXY_PROVIDERS_VARIABLE,
  ].filter(Boolean)
  if (missing.length) {
    throw new Error(
      `OAuth proxy is partly configured: ${missing.join(', ')} not set. Set ${OAUTH_PROXY_SECRET_ID}, ${OAUTH_PROXY_URL_VARIABLE} and ${OAUTH_PROXY_PROVIDERS_VARIABLE} together, or none of them.`
    )
  }

  return {
    productionURL: productionURL!,
    secret: secret as string,
    keyId,
    providers: parseProviders(providerList!),
  }
}

type Hook = {
  matcher: (context: any) => boolean
  handler: ReturnType<typeof createAuthMiddleware>
}

const isSignInPath = (path: string | undefined) =>
  !!path?.startsWith('/sign-in/social') || path === '/link-social'

/**
 * Better Auth's proxy plugin reroutes every provider's sign-in. This keeps its
 * sign-in hooks to the proxied ones; its callback hooks already act only on a
 * hand-back the proxy sealed.
 */
const forProvidersOnly = (hooks: Hook[], proxied: Set<string>): Hook[] =>
  hooks.map((hook) => ({
    handler: hook.handler,
    matcher: (context) =>
      hook.matcher(context) &&
      (!isSignInPath(context.path) || proxied.has(context.body?.provider)),
  }))

const proxyOnly = (
  config: OAuthProxyConfig & { secret: string },
  proxied: Set<string>
) => {
  const plugin = oAuthProxy({
    productionURL: config.productionURL,
    secret: config.secret,
  })
  return {
    ...plugin,
    hooks: {
      before: forProvidersOnly(plugin.hooks.before as Hook[], proxied),
      after: forProvidersOnly(plugin.hooks.after as Hook[], proxied),
    },
  }
}

/**
 * Refuses a hand-back for a provider that is not proxied, so the key shared with
 * the proxy cannot sign anyone in through a provider the app runs itself. The
 * deprecated hand-back endpoint names no provider, so it is always refused.
 */
const handBackGuard = (proxied: Set<string>) => ({
  id: 'oauth-proxy-hand-back-guard',
  hooks: {
    before: [
      {
        matcher: (context: { path?: string; params?: { id?: string } }) =>
          context.path === '/oauth-proxy-callback' ||
          (context.path === '/callback/:id/oauth-proxy' &&
            !proxied.has(context.params?.id ?? '')),
        handler: createAuthMiddleware(async () => {
          throw new APIError('NOT_FOUND')
        }),
      },
    ],
  },
})

const keyIdPrefix = (keyId: string, proxied: Set<string>) => ({
  id: 'oauth-proxy-key-id',
  hooks: {
    after: [
      {
        matcher: (context: { path?: string; body?: { provider?: string } }) =>
          isSignInPath(context.path) &&
          proxied.has(context.body?.provider ?? ''),
        handler: createAuthMiddleware(async (ctx) => {
          const returned = ctx.context.returned
          if (!returned || typeof returned !== 'object' || !('url' in returned))
            return
          if (typeof returned.url !== 'string') return
          const url = new URL(returned.url)
          const state = url.searchParams.get('state')
          if (!state) return
          url.searchParams.set('state', `${keyId}.${state}`)
          ctx.context.returned = { ...returned, url: url.toString() }
        }),
      },
    ],
  },
})

type SocialProvider = {
  clientId?: string | string[]
  clientSecret?: string
  enabled?: boolean
  redirectURI?: string
  disableSignUp?: boolean
  disableImplicitSignUp?: boolean
}

/** The app's providers as better-auth would read them, a function one called. */
const resolveProviders = async (
  socialProviders: Record<string, unknown>
): Promise<Record<string, SocialProvider | undefined>> =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(socialProviders).map(async ([id, entry]) => [
        id,
        typeof entry === 'function' ? await entry() : entry,
      ])
    )
  )

const holdsPlaceholder = (
  found: [string, SocialProvider | undefined]
): found is [string, SocialProvider] =>
  found[1]?.clientSecret === OAUTH_PROXY_PLACEHOLDER_CLIENT_SECRET &&
  found[1].enabled !== false

/**
 * Options a proxy hand-back ignores: better-auth takes them from what the proxy
 * sends, so proxying such a provider would sign up people the app refuses.
 */
const unproxiableOption = (provider: SocialProvider) =>
  (['disableSignUp', 'disableImplicitSignUp'] as const).find(
    (option) => provider[option]
  )

/**
 * Sends the app's sign-in through a host's OAuth proxy, for each provider the
 * app configures with the host's placeholder secret and the stage lists. The app
 * decides which providers exist: one it does not configure is never added, and
 * one with its own credentials is left alone.
 *
 * A placeholder names the host's shared client, so it never accepts a raw ID
 * token, and is turned off unless it can be proxied.
 *
 * better-auth resolves its plugins and providers once, at construction, so the
 * proxy cannot be bolted onto a finished instance. The app's own options are
 * read back off it and a second instance is built from them.
 */
export const applyOAuthProxy = async <I extends BetterAuthInstance>(
  instance: I,
  services: ProxyServices
): Promise<I> => {
  const config = await resolveOAuthProxyConfig(services)
  const options = instance.options ?? {}
  const providers = await resolveProviders(options.socialProviders ?? {})
  const placeholders = Object.entries(providers).filter(holdsPlaceholder)
  if (!placeholders.length) return instance

  const proxied = new Set(
    placeholders
      .filter(([id, provider]) => {
        if (!config?.providers.includes(id)) {
          services.logger?.warn(
            `pikku: ${id} holds the host's placeholder secret but is not listed in ${OAUTH_PROXY_PROVIDERS_VARIABLE}, so it is turned off.`
          )
          return false
        }
        const option = unproxiableOption(provider)
        if (option) {
          services.logger?.warn(
            `pikku: ${id} sets ${option}, which sign-in through a proxy cannot enforce, so it is turned off. Give ${id} your own credentials to use it here.`
          )
          return false
        }
        return true
      })
      .map(([id]) => id)
  )

  const google = placeholders.find(([id]) => id === 'google')?.[1]
  const oneTap = (options.plugins ?? []).find(
    (plugin: { id?: string }) => plugin.id === 'one-tap'
  ) as { options?: { clientId?: string | string[] } } | undefined
  if (
    google &&
    oneTap &&
    [oneTap.options?.clientId || google.clientId]
      .flat()
      .some((id) => [google.clientId].flat().includes(id))
  ) {
    throw new Error(
      "Google sign-in uses the host's shared client, and the oneTap plugin would accept Google ID tokens issued to it. Give oneTap the app's own clientId, remove the oneTap plugin, or give google your own credentials."
    )
  }

  if (proxied.size) {
    services.logger?.info(
      `pikku: OAuth sign-in for ${[...proxied].join(', ')} goes through ${config!.productionURL}.`
    )
  }

  return betterAuth({
    ...options,
    socialProviders: {
      ...providers,
      ...Object.fromEntries(
        placeholders.map(([id, { redirectURI, ...provider }]) => [
          id,
          {
            ...provider,
            ...(proxied.has(id) ? {} : { redirectURI, enabled: false }),
            disableIdTokenSignIn: true,
          },
        ])
      ),
    } as typeof options.socialProviders,
    plugins: [
      ...(options.plugins ?? []),
      ...(proxied.size
        ? [
            proxyOnly(config!, proxied),
            handBackGuard(proxied),
            ...(config!.keyId ? [keyIdPrefix(config!.keyId, proxied)] : []),
          ]
        : []),
    ],
  }) as unknown as I
}
