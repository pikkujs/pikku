import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  createAuthMachineUser,
  createAuthUserApiKey,
  resetAuthUserTwoFactor,
  revokeAuthUserApiKey,
  revokeAuthUserSession,
  setAuthMachineUserOwner,
  unlockAuthUserTwoFactor,
} from '../src/admin-users.js'
import {
  revokeAuthOAuthClientTokens,
  rotateAuthOAuthClientSecret,
  setAuthOAuthClientDisabled,
  setAuthOAuthClientOwner,
} from '../src/admin-oauth-clients.js'
import { fakeAuth } from './helpers/fake-auth.js'

const name = (e: any) => e?.constructor?.name

describe('two-step', () => {
  const setup = () =>
    fakeAuth(
      {
        user: [{ id: 'u', email: 'u@x', twoFactorEnabled: true }],
        twoFactor: [
          {
            id: 't',
            userId: 'u',
            failedVerificationCount: 5,
            lockedUntil: new Date(Date.now() + 1e6),
          },
        ],
      },
      { plugins: ['two-factor'] }
    )

  test('unlock clears the lock and the count, keeping the setup', async () => {
    const { auth, tables } = setup()
    await unlockAuthUserTwoFactor(auth, 'u')
    assert.equal(tables.twoFactor[0].failedVerificationCount, 0)
    assert.equal(tables.twoFactor[0].lockedUntil, null)
    assert.equal(tables.user[0].twoFactorEnabled, true)
  })

  test('reset removes the setup and turns it off', async () => {
    const { auth, tables } = setup()
    await resetAuthUserTwoFactor(auth, 'u')
    assert.equal(tables.twoFactor.length, 0)
    assert.equal(tables.user[0].twoFactorEnabled, false)
  })

  test('both are 501 without the plugin', async () => {
    const { auth } = fakeAuth({ user: [{ id: 'u' }] })
    await assert.rejects(
      unlockAuthUserTwoFactor(auth, 'u'),
      (e) => name(e) === 'NotImplementedError'
    )
    await assert.rejects(
      resetAuthUserTwoFactor(auth, 'u'),
      (e) => name(e) === 'NotImplementedError'
    )
  })
})

describe('sessions', () => {
  test("one session of that user goes; someone else's id is not found", async () => {
    const { auth, tables } = fakeAuth({
      user: [{ id: 'u' }, { id: 'v' }],
      session: [
        { id: 's1', userId: 'u', token: 't1' },
        { id: 's2', userId: 'v', token: 't2' },
      ],
    })
    await assert.rejects(
      revokeAuthUserSession(auth, { userId: 'u', sessionId: 's2' }),
      (e) => name(e) === 'NotFoundError'
    )
    await revokeAuthUserSession(auth, { userId: 'u', sessionId: 's1' })
    assert.deepEqual(
      tables.session.map((s) => s.id),
      ['s2']
    )
  })
})

describe('API keys', () => {
  const setup = (calls: any[] = []) =>
    fakeAuth(
      {
        user: [
          { id: 'u', email: 'u@x' },
          { id: 'v', email: 'v@x' },
        ],
        apikey: [{ id: 'k', referenceId: 'u' }],
      },
      {
        plugins: ['api-key'],
        api: {
          createApiKey: async (args: any) => {
            calls.push(['create', args])
            return { id: 'new', key: 'secret', start: 'sec' }
          },
          updateApiKey: async (args: any) => {
            calls.push(['update', args])
          },
        },
      }
    )

  test('creating goes through the plugin with the expiry in seconds', async () => {
    const calls: any[] = []
    const { auth } = setup(calls)
    const key = await createAuthUserApiKey(auth, {
      userId: 'u',
      name: 'k',
      expiresInDays: 1,
    })
    assert.deepEqual(key, { id: 'new', key: 'secret', start: 'sec' })
    assert.equal(calls[0][1].body.expiresIn, 86400)
  })

  test('a plugin refusal comes back as a 4xx, not a 500', async () => {
    const { auth } = fakeAuth(
      { user: [{ id: 'u' }] },
      {
        plugins: ['api-key'],
        api: {
          createApiKey: async () => {
            const error: any = new Error('Name is too long')
            error.name = 'APIError'
            error.statusCode = 400
            throw error
          },
        },
      }
    )
    await assert.rejects(
      createAuthUserApiKey(auth, { userId: 'u', name: 'x' }),
      (e) => name(e) === 'BadRequestError'
    )
  })

  test('a key kept only in secondary storage is refused clearly, and configId is passed along', async () => {
    const calls: any[] = []
    const only = fakeAuth(
      { user: [{ id: 'u' }], apikey: [] },
      {
        plugins: ['api-key'],
        pluginOptions: { 'api-key': { storage: 'secondary-storage' } },
      }
    )
    await assert.rejects(
      revokeAuthUserApiKey(only.auth, { userId: 'u', keyId: 'k' }),
      (e) => name(e) === 'NotImplementedError'
    )
    const { auth, tables } = setup(calls)
    tables.apikey[0].configId = 'other'
    await revokeAuthUserApiKey(auth, { userId: 'u', keyId: 'k' })
    assert.equal(calls[0][1].body.configId, 'other')
  })

  test("revoking disables through the plugin first, then deletes; another user's key is not found", async () => {
    const calls: any[] = []
    const { auth, tables } = setup(calls)
    await assert.rejects(
      revokeAuthUserApiKey(auth, { userId: 'v', keyId: 'k' }),
      (e) => name(e) === 'NotFoundError'
    )
    await revokeAuthUserApiKey(auth, { userId: 'u', keyId: 'k' })
    assert.equal(calls[0][0], 'update')
    assert.equal(calls[0][1].body.enabled, false)
    assert.equal(tables.apikey.length, 0)
  })
})

describe('machine users', () => {
  const setup = () =>
    fakeAuth(
      {
        user: [
          { id: 'pia', email: 'pia@x' },
          { id: 'bot', email: 'bot@x', machineUser: true },
        ],
      },
      { plugins: ['pikku-machine-user'] }
    )

  test('is made with a synthetic address and an owner who is a person', async () => {
    const { auth, tables } = setup()
    const id = await createAuthMachineUser(auth, {
      name: 'Billing Bot',
      ownerId: 'pia',
    })
    const made = tables.user.find((u) => u.id === id)!
    assert.match(made.email, /^billing-bot-[0-9a-f]{8}@machine\.invalid$/)
    assert.equal(made.machineUser, true)
    assert.equal(made.machineOwnerId, 'pia')
    await assert.rejects(
      createAuthMachineUser(auth, { name: 'x', ownerId: 'bot' }),
      (e) => name(e) === 'BadRequestError'
    )
    await assert.rejects(
      createAuthMachineUser(auth, { name: 'x', ownerId: 'nobody' }),
      (e) => name(e) === 'NotFoundError'
    )
  })

  test('the owner can change, to a person only', async () => {
    const { auth, tables } = setup()
    await setAuthMachineUserOwner(auth, { userId: 'bot', ownerId: 'pia' })
    assert.equal(tables.user[1].machineOwnerId, 'pia')
    await assert.rejects(
      setAuthMachineUserOwner(auth, { userId: 'pia', ownerId: 'pia' }),
      (e) => name(e) === 'NotFoundError'
    )
  })

  test('is 501 without the plugin', async () => {
    const { auth } = fakeAuth({ user: [{ id: 'pia' }] })
    await assert.rejects(
      createAuthMachineUser(auth, { name: 'x', ownerId: 'pia' }),
      (e) => name(e) === 'NotImplementedError'
    )
  })
})

describe('OAuth apps', () => {
  const setup = (api: any = {}) =>
    fakeAuth(
      {
        user: [
          { id: 'owner', email: 'o@x' },
          { id: 'other', email: 'p@x' },
        ],
        oauthClient: [
          {
            id: 'c',
            clientId: 'cid',
            clientSecret: 'hash',
            userId: 'owner',
            disabled: false,
          },
        ],
        oauthAccessToken: [
          {
            id: 'a1',
            clientId: 'cid',
            revoked: null,
            expiresAt: new Date(Date.now() + 1e6),
          },
          {
            id: 'a2',
            clientId: 'cid',
            revoked: null,
            expiresAt: new Date(Date.now() - 1e6),
          },
        ],
        oauthRefreshToken: [
          {
            id: 'r1',
            clientId: 'cid',
            revoked: null,
            expiresAt: new Date(Date.now() + 1e6),
          },
        ],
      },
      { plugins: ['oauth-provider', 'bearer'], api }
    )

  test('revoking counts the live tokens and marks them all revoked', async () => {
    const { auth, tables } = setup()
    assert.equal(await revokeAuthOAuthClientTokens(auth, 'cid'), 2)
    assert.ok(tables.oauthAccessToken.every((t) => t.revoked))
    assert.equal(await revokeAuthOAuthClientTokens(auth, 'cid'), 0)
  })

  test('disable and owner', async () => {
    const { auth, tables } = setup()
    await setAuthOAuthClientDisabled(auth, { clientId: 'cid', disabled: true })
    assert.equal(tables.oauthClient[0].disabled, true)
    await setAuthOAuthClientOwner(auth, { clientId: 'cid', ownerId: 'other' })
    assert.equal(tables.oauthClient[0].userId, 'other')
    await assert.rejects(
      setAuthOAuthClientOwner(auth, { clientId: 'cid', ownerId: 'ghost' }),
      (e) => name(e) === 'NotFoundError'
    )
    await assert.rejects(
      setAuthOAuthClientDisabled(auth, { clientId: 'nope', disabled: true }),
      (e) => name(e) === 'NotFoundError'
    )
  })

  test('rotating writes a new hashed secret straight to the app, no session involved', async () => {
    const { auth, tables } = setup()
    const before = tables.oauthClient[0].clientSecret
    const secret = await rotateAuthOAuthClientSecret(auth, 'cid')
    assert.match(secret, /^[A-Za-z]{32}$/)
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
    )
    const expected = btoa(String.fromCharCode(...digest))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    assert.equal(tables.oauthClient[0].clientSecret, expected)
    assert.notEqual(tables.oauthClient[0].clientSecret, before)
    assert.equal((tables.session ?? []).length, 0)
  })

  test('rotating follows the plugin: its generator, prefix and own hash', async () => {
    const { auth, tables } = fakeAuth(
      {
        user: [],
        oauthClient: [{ id: 'c', clientId: 'cid', clientSecret: 'x' }],
      },
      {
        plugins: ['oauth-provider'],
        pluginOptions: {
          'oauth-provider': {
            generateClientSecret: () => 'fixed',
            prefix: { clientSecret: 'sec_' },
            storeClientSecret: { hash: async (v: string) => `h(${v})` },
          },
        },
      }
    )
    assert.equal(await rotateAuthOAuthClientSecret(auth, 'cid'), 'sec_fixed')
    assert.equal(tables.oauthClient[0].clientSecret, 'h(fixed)')
  })

  test('rotating refuses a public client, and an unknown app', async () => {
    const { auth, tables } = setup()
    await assert.rejects(
      rotateAuthOAuthClientSecret(auth, 'nope'),
      (e) => name(e) === 'NotFoundError'
    )
    tables.oauthClient[0].clientSecret = null
    await assert.rejects(
      rotateAuthOAuthClientSecret(auth, 'cid'),
      (e) => name(e) === 'BadRequestError'
    )
  })

  test('rotating stores the secret encrypted when the plugin says so, and it decrypts back', async () => {
    const { symmetricDecrypt } = await import('better-auth/crypto')
    const { auth, tables, context } = fakeAuth(
      {
        user: [],
        oauthClient: [{ id: 'c', clientId: 'cid', clientSecret: 'x' }],
      },
      {
        plugins: ['oauth-provider'],
        pluginOptions: {
          'oauth-provider': {
            storeClientSecret: 'encrypted',
            disableJwtPlugin: true,
          },
        },
      }
    )
    ;(context as any).secretConfig = 'test-secret'
    const secret = await rotateAuthOAuthClientSecret(auth, 'cid')
    assert.equal(
      await symmetricDecrypt({
        key: 'test-secret',
        data: tables.oauthClient[0].clientSecret,
      }),
      secret
    )
  })

  test('rotating refuses a trusted app and one that authenticates with none', async () => {
    const { auth, tables } = fakeAuth(
      {
        user: [],
        oauthClient: [{ id: 'c', clientId: 'cid', clientSecret: 'x' }],
      },
      {
        plugins: ['oauth-provider'],
        pluginOptions: {
          'oauth-provider': { cachedTrustedClients: new Set(['cid']) },
        },
      }
    )
    await assert.rejects(
      rotateAuthOAuthClientSecret(auth, 'cid'),
      (e) => name(e) === 'BadRequestError'
    )
    const none = fakeAuth(
      {
        user: [],
        oauthClient: [
          {
            id: 'c',
            clientId: 'cid',
            clientSecret: 'x',
            tokenEndpointAuthMethod: 'none',
          },
        ],
      },
      { plugins: ['oauth-provider'] }
    )
    await assert.rejects(
      rotateAuthOAuthClientSecret(none.auth, 'cid'),
      (e) => name(e) === 'BadRequestError'
    )
    assert.equal(tables.oauthClient[0].clientSecret, 'x')
  })
})
