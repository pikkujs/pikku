import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'

import { pikkuVirtualUser } from '../src/virtual-user-plugin.js'
import { DEV_VIRTUAL_USER_SIGN_IN_ENV } from '../src/virtual-user-sign-in-gate.js'
import {
  pikkuDelegatedAuth,
  DELEGATED_PROVIDER_ID,
  type UpstreamIdentity,
} from '../src/delegated-auth-plugin.js'
import {
  pikkuCredentialOAuth,
  PLATFORM_USER_ID,
} from '../src/credential-oauth.plugin.js'

/**
 * Who provisioned a user, as better-auth is told it.
 *
 * `internalAdapter.createUser(user, source)` routes `source` through
 * `assertValidUserInfoSource` and on into the app's `user.validateUserInfo`
 * hook, which is the only place an app can refuse a JIT-provisioned account —
 * "no delegated users from this upstream", "virtual users only outside production".
 * A hook that cannot tell which plugin is asking cannot make that call, and a
 * plugin that passes no source at all is refused outright, so the second
 * argument is load-bearing rather than decorative.
 *
 * Configuring the hook is what makes it observable: without it better-auth
 * never reads `source`, and dropping the argument would change nothing any
 * other test can see.
 */
const sourceRecorder = () => {
  const methods: string[] = []
  return {
    methods,
    user: {
      validateUserInfo: async ({ source }: any) => {
        methods.push(source?.method)
        return undefined
      },
    },
  }
}

const emptyDb = (): Record<string, any[]> => ({
  user: [],
  session: [],
  account: [],
  verification: [],
})

// Each test builds its auth with different options, and `Auth<O>` is invariant
// in them, so the helper asks only for the handler it calls.
const post = (
  auth: { handler: (request: Request) => Promise<Response> },
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {}
) =>
  auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
        ...headers,
      },
      body: JSON.stringify(body),
    })
  )

describe('every plugin tells better-auth who is provisioning the user', () => {
  beforeEach(() => {
    process.env[DEV_VIRTUAL_USER_SIGN_IN_ENV] = 'true'
  })
  afterEach(() => {
    delete process.env[DEV_VIRTUAL_USER_SIGN_IN_ENV]
  })

  test('a virtual user is provisioned as `virtualUser`', async () => {
    const db = emptyDb()
    const recorder = sourceRecorder()
    const auth = betterAuth({
      baseURL: 'http://localhost:3000',
      secret: 'better-auth-test-secret',
      database: memoryAdapter(db),
      emailAndPassword: { enabled: true },
      user: recorder.user,
      plugins: [pikkuVirtualUser()],
    })

    const res: Response = await (auth.api as any).signInVirtualUserInternal({
      body: { email: 'customer@virtualuser.local', name: 'Customer' },
      asResponse: true,
    })

    assert.equal(res.status, 200, await res.text())
    assert.deepEqual(recorder.methods, ['virtualUser'])
  })

  test('a delegated user is provisioned as the delegated provider', async () => {
    const db = emptyDb()
    const recorder = sourceRecorder()
    const identity: UpstreamIdentity = {
      externalId: 'bb2-1',
      email: 'jane@corp.com',
      name: 'Jane Doe',
      credential: { token: 'jwt-1', expiresAt: 4102444800 },
    }
    const auth = betterAuth({
      baseURL: 'http://localhost:3000',
      secret: 'better-auth-test-secret',
      database: memoryAdapter(db),
      emailAndPassword: { enabled: true },
      user: recorder.user,
      plugins: [
        pikkuDelegatedAuth({
          authenticate: async () => identity,
          storeCredential: async () => {},
        }),
      ],
    })

    const res = await post(auth, '/sign-in/delegated', {
      email: 'jane@corp.com',
      password: 'hunter2',
    })

    assert.equal(res.status, 200, await res.text())
    assert.deepEqual(recorder.methods, [DELEGATED_PROVIDER_ID])
  })

  // The platform user is provisioned mid-link rather than at sign-in, so it
  // reaches the same gate — and an app that configures the hook would have its
  // singleton links answered 403 if this one were the plugin that forgot.
  test('the singleton platform user is provisioned as `credential-oauth`', async () => {
    const db = emptyDb()
    const recorder = sourceRecorder()
    const config = [
      {
        providerId: 'shared',
        type: 'singleton' as const,
        clientId: 'shared-client',
        clientSecret: 'shared-secret',
        authorizationUrl: 'https://shared.example/authorize',
        tokenUrl: 'https://shared.example/token',
        scopes: ['read'],
      },
    ]
    const build = (scopeService?: any) =>
      betterAuth({
        baseURL: 'http://localhost:3000',
        secret: 'better-auth-test-secret',
        database: memoryAdapter(db),
        emailAndPassword: { enabled: true },
        user: recorder.user,
        plugins: [pikkuCredentialOAuth({ config, scopeService } as any)],
      })

    const signUp = await post(build(), '/sign-up/email', {
      email: 'admin@example.com',
      password: 'CorrectHorse1!',
      name: 'Admin',
    })
    const { user } = await signUp.json()
    const cookie = signUp.headers.getSetCookie().join('; ')

    const res = await post(
      build({ resolveScopes: async () => ['admin'] }),
      '/credential-oauth/link',
      { providerId: 'shared' },
      { cookie }
    )

    assert.equal(res.status, 200, await res.text())
    assert.equal(
      db.user!.some((row) => row.id === PLATFORM_USER_ID),
      true
    )
    assert.deepEqual(
      recorder.methods.slice(recorder.methods.indexOf('credential-oauth')),
      ['credential-oauth'],
      `the platform user, provisioned after ${user.email} signed up, names the plugin that asked for it`
    )
  })
})
