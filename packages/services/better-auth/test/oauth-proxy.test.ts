import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { oneTap } from 'better-auth/plugins'

import { applyOAuthProxy, resolveOAuthProxyConfig } from '../src/oauth-proxy.js'

const PROXY = 'https://oauth.example.com'
const KEY_ID = '11111111-1111-4111-8111-111111111111'

const makeServices = (
  secrets: Record<string, unknown>,
  variables: Record<string, string>
) => {
  const logs: string[] = []
  return {
    logs,
    services: {
      logger: {
        info: (m: string) => logs.push(m),
        warn: (m: string) => logs.push(m),
      } as any,
      secrets: {
        getSecret: async (id: string) => {
          if (!(id in secrets))
            throw new Error(`Requested secret not found: ${id}`)
          return { reveal: () => secrets[id] }
        },
      },
      variables: { get: async (id: string) => variables[id] },
    },
  }
}

const SHARED_GOOGLE = {
  clientId: 'cloud-google-id',
  clientSecret: 'oauth-proxy',
}
const OWN_GITHUB = { clientId: 'own-github', clientSecret: 'own-secret' }

const full = (providers = 'google') =>
  makeServices(
    { OAUTH_PROXY_SECRET: 'stage-key' },
    {
      OAUTH_PROXY_URL: PROXY,
      OAUTH_PROXY_PROVIDERS: providers,
      OAUTH_PROXY_KEY_ID: KEY_ID,
    }
  )

const signInUrl = async (auth: any, provider: string) => {
  const result = await auth.api.signInSocial({
    body: { provider, callbackURL: '/app' },
  })
  return new URL(result.url!)
}

const assertNoIdToken = (auth: any) =>
  assert.rejects(
    () =>
      auth.api.signInSocial({
        body: {
          provider: 'google',
          idToken: { token: 'eyJhbGciOiJSUzI1NiJ9.e30.sig' },
        },
      }),
    (error: any) => error?.body?.code === 'ID_TOKEN_NOT_SUPPORTED'
  )

const makeAuth = (
  socialProviders?: Record<string, unknown>,
  plugins: any[] = []
) =>
  betterAuth({
    secret: 'test-secret-test-secret-test-secret',
    baseURL: 'https://stage.example.com',
    database: memoryAdapter({}),
    emailAndPassword: { enabled: true },
    socialProviders: socialProviders as any,
    plugins,
  })

describe('resolveOAuthProxyConfig', () => {
  test('is null when nothing is configured', async () => {
    const { services } = makeServices({}, {})
    assert.equal(await resolveOAuthProxyConfig(services), null)
  })

  test('reads a full configuration', async () => {
    const { services } = full()
    const config = await resolveOAuthProxyConfig(services)
    assert.deepEqual(config, {
      productionURL: PROXY,
      secret: 'stage-key',
      keyId: KEY_ID,
      providers: ['google'],
    })
  })

  test('is null when the stage lists no providers', async () => {
    const { services } = makeServices(
      { OAUTH_PROXY_SECRET: 'stage-key' },
      { OAUTH_PROXY_URL: PROXY, OAUTH_PROXY_PROVIDERS: 'none' }
    )
    assert.equal(await resolveOAuthProxyConfig(services), null)
  })

  test('does not read a backend failure as no configuration', async () => {
    const { services } = makeServices({}, {})
    services.secrets.getSecret = async () => {
      throw new Error('connection refused')
    }
    await assert.rejects(
      () => resolveOAuthProxyConfig(services),
      /connection refused/
    )
  })

  test('reads a secret this wiring was not granted as absent', async () => {
    const { services } = makeServices({}, {})
    services.secrets.getSecret = async (id: string) => {
      throw new Error(`Access denied to secret key: ${id}`)
    }
    assert.equal(await resolveOAuthProxyConfig(services), null)
  })

  test('is null when only the secret is present', async () => {
    const { services } = makeServices({ OAUTH_PROXY_SECRET: 'made-up' }, {})
    assert.equal(await resolveOAuthProxyConfig(services), null)
  })

  test('names the secret when the variables are set without it', async () => {
    const { services } = makeServices(
      {},
      { OAUTH_PROXY_URL: PROXY, OAUTH_PROXY_PROVIDERS: 'google' }
    )
    await assert.rejects(
      () => resolveOAuthProxyConfig(services),
      /partly configured: OAUTH_PROXY_SECRET not set/
    )
  })

  test('names what is missing when only part is set', async () => {
    const { services } = makeServices(
      { OAUTH_PROXY_SECRET: 'stage-key' },
      { OAUTH_PROXY_URL: PROXY }
    )
    await assert.rejects(
      () => resolveOAuthProxyConfig(services),
      /partly configured: OAUTH_PROXY_PROVIDERS not set/
    )
  })

  test('lists the providers without reading their secrets', async () => {
    const { services } = makeServices(
      { OAUTH_PROXY_SECRET: 'k' },
      { OAUTH_PROXY_URL: PROXY, OAUTH_PROXY_PROVIDERS: ' GitHub, nope ' }
    )
    const config = await resolveOAuthProxyConfig(services)
    assert.deepEqual(config?.providers, ['github', 'nope'])
  })
})

describe('applyOAuthProxy', () => {
  test('returns the same instance when the proxy is not configured', async () => {
    const { services } = makeServices({}, {})
    const auth = makeAuth({ github: OWN_GITHUB })
    assert.equal(await applyOAuthProxy(auth, services), auth)
  })

  test('sends an app provider holding the host placeholder through the proxy', async () => {
    const { services, logs } = full()
    const auth = await applyOAuthProxy(
      makeAuth({ google: SHARED_GOOGLE }),
      services
    )

    const url = await signInUrl(auth, 'google')

    assert.equal(url.host, 'accounts.google.com')
    assert.equal(url.searchParams.get('client_id'), 'cloud-google-id')
    assert.equal(
      url.searchParams.get('redirect_uri'),
      `${PROXY}/api/auth/callback/google`
    )
    assert.ok(url.searchParams.get('state')!.startsWith(`${KEY_ID}.`))
    assert.match(
      logs.join('\n'),
      /google goes through https:\/\/oauth.example.com/
    )
  })

  test('never adds a provider the app does not configure', async () => {
    const { services } = full()
    const auth = makeAuth({ github: OWN_GITHUB })
    const result = await applyOAuthProxy(auth, services)

    assert.equal(result, auth)
    assert.equal((result as any).options.socialProviders.google, undefined)
  })

  test('leaves a provider with the app’s own credentials alone, even when listed', async () => {
    const { services } = full('google,github')
    const auth = await applyOAuthProxy(
      makeAuth({ github: OWN_GITHUB, google: SHARED_GOOGLE }),
      services
    )

    const own = await signInUrl(auth, 'github')
    assert.equal(own.searchParams.get('client_id'), 'own-github')
    assert.equal(
      own.searchParams.get('redirect_uri'),
      'https://stage.example.com/api/auth/callback/github'
    )
    assert.ok(!own.searchParams.get('state')!.startsWith(`${KEY_ID}.`))

    const shared = await signInUrl(auth, 'google')
    assert.equal(
      shared.searchParams.get('redirect_uri'),
      `${PROXY}/api/auth/callback/google`
    )
  })

  test('tells the two apart on a request over HTTP', async () => {
    const { services } = full('google,github')
    const auth = await applyOAuthProxy(
      makeAuth({ github: OWN_GITHUB, google: SHARED_GOOGLE }),
      services
    )
    const redirectUri = async (provider: string) => {
      const response = await auth.handler(
        new Request('https://stage.example.com/api/auth/sign-in/social', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://stage.example.com',
          },
          body: JSON.stringify({ provider, callbackURL: '/app' }),
        })
      )
      const { url } = (await response.json()) as { url: string }
      return new URL(url).searchParams.get('redirect_uri')
    }

    assert.equal(
      await redirectUri('github'),
      'https://stage.example.com/api/auth/callback/github'
    )
    assert.equal(
      await redirectUri('google'),
      `${PROXY}/api/auth/callback/google`
    )
  })

  test('accepts a proxy hand-back only for a proxied provider', async () => {
    const { services } = full('google')
    const auth = await applyOAuthProxy(
      makeAuth({ github: OWN_GITHUB, google: SHARED_GOOGLE }),
      services
    )
    const status = async (path: string) =>
      (
        await auth.handler(
          new Request(
            `https://stage.example.com/api/auth${path}?callbackURL=%2Fapp&profile=sealed`
          )
        )
      ).status

    assert.equal(await status('/callback/github/oauth-proxy'), 404)
    assert.equal(await status('/oauth-proxy-callback'), 404)
    assert.notEqual(await status('/callback/google/oauth-proxy'), 404)
  })

  test('reads a provider the app declares as an async function', async () => {
    const { services } = full()
    const auth = await applyOAuthProxy(
      makeAuth({ google: async () => SHARED_GOOGLE }),
      services
    )

    const url = await signInUrl(auth, 'google')

    assert.equal(
      url.searchParams.get('redirect_uri'),
      `${PROXY}/api/auth/callback/google`
    )
  })

  test('refuses a raw id token for the shared client', async () => {
    const { services } = full()
    const auth = await applyOAuthProxy(
      makeAuth({ google: SHARED_GOOGLE }),
      services
    )

    await assertNoIdToken(auth)
  })

  for (const [name, option] of [
    ['disableSignUp', { disableSignUp: true }],
    ['disableImplicitSignUp', { disableImplicitSignUp: true }],
  ] as const) {
    test(`does not proxy a provider that sets ${name}, which a hand-back would ignore`, async () => {
      const { services, logs } = full()
      const auth = await applyOAuthProxy(
        makeAuth({ google: { ...SHARED_GOOGLE, ...option } }),
        services
      )

      await assert.rejects(() => signInUrl(auth, 'google'))
      assert.match(logs.join('\n'), new RegExp(`google sets ${name}`))
    })
  }

  test('turns off a placeholder provider the stage does not proxy', async () => {
    const { services } = full('github')
    const auth = await applyOAuthProxy(
      makeAuth({ google: SHARED_GOOGLE, github: OWN_GITHUB }),
      services
    )

    await assert.rejects(
      () => signInUrl(auth, 'google'),
      (error: any) => error?.body?.code === 'PROVIDER_NOT_FOUND'
    )
    assert.equal(
      (await signInUrl(auth, 'github')).searchParams.get('client_id'),
      'own-github'
    )
  })

  test('asks a provider declared as a function only once when rebuilding', async () => {
    const { services } = full()
    let calls = 0
    const auth = makeAuth({
      google: SHARED_GOOGLE,
      github: async () => {
        calls++
        return OWN_GITHUB
      },
    })
    await auth.$context
    const before = calls

    await (
      await applyOAuthProxy(auth, services)
    ).$context

    assert.equal(calls - before, 1)
  })

  for (const [name, configured] of [
    ['the stage does not list the provider', () => full('github')],
    ['the stage turns the proxy off', () => full('none')],
    ['there is no proxy configuration', () => makeServices({}, {})],
  ] as const) {
    test(`refuses a raw id token for the shared client when ${name}`, async () => {
      const { services } = configured()
      const auth = await applyOAuthProxy(
        makeAuth({ google: SHARED_GOOGLE }),
        services
      )

      await assert.rejects(() =>
        auth.api.signInSocial({
          body: {
            provider: 'google',
            idToken: { token: 'eyJhbGciOiJSUzI1NiJ9.e30.sig' },
          },
        })
      )
      assert.ok(
        !(auth as any).options.plugins?.some((p: any) => p.id === 'oauth-proxy')
      )
    })
  }

  test('leaves the app its other options and plugins', async () => {
    const { services } = full()
    const auth = await applyOAuthProxy(
      makeAuth({ google: { ...SHARED_GOOGLE, prompt: 'select_account' } }, [
        oneTap({ clientId: 'own-google-id' }),
      ]),
      services
    )
    const options = (auth as any).options
    assert.equal(options.socialProviders.google.prompt, 'select_account')
    assert.equal(options.emailAndPassword.enabled, true)
    assert.ok(options.plugins.some((p: any) => p.id === 'one-tap'))
  })

  test('omits the key id prefix when none is configured', async () => {
    const { services } = makeServices(
      { OAUTH_PROXY_SECRET: 'stage-key' },
      { OAUTH_PROXY_URL: PROXY, OAUTH_PROXY_PROVIDERS: 'google' }
    )
    const auth = await applyOAuthProxy(
      makeAuth({ google: SHARED_GOOGLE }),
      services
    )
    const url = await signInUrl(auth, 'google')
    assert.ok(!url.searchParams.get('state')!.includes('.'))
  })

  test('refuses a oneTap plugin that would trust the shared Google client', async () => {
    for (const configured of [full(), makeServices({}, {})]) {
      for (const plugin of [
        oneTap(),
        oneTap({ clientId: 'cloud-google-id' }),
        oneTap({ clientId: '' }),
      ]) {
        await assert.rejects(
          () =>
            applyOAuthProxy(
              makeAuth({ google: SHARED_GOOGLE }, [plugin]),
              configured.services
            ),
          /oneTap plugin would accept Google ID tokens/
        )
      }
    }
  })
})
