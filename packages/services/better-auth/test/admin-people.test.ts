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

  test("rotating signs the owner's session token like the bearer plugin checks, and removes the session", async () => {
    let header = ''
    const { auth, tables } = setup({
      rotateClientSecret: async ({ headers, body }: any) => {
        header = headers.get('authorization')
        assert.equal(body.client_id, 'cid')
        return { client_secret: 'new-secret' }
      },
    })
    assert.equal(await rotateAuthOAuthClientSecret(auth, 'cid'), 'new-secret')
    assert.match(header, /^Bearer tok-\d+\.[A-Za-z0-9%]+$/)
    assert.match(
      decodeURIComponent(header.slice(7)),
      /^tok-\d+\.[A-Za-z0-9+/]+=*$/
    )
    assert.equal(tables.session.length, 0)
  })

  test('rotating refuses an app without an owner or without a secret, and works without a session leak when better-auth refuses', async () => {
    const { auth, tables } = setup({
      rotateClientSecret: async () => {
        const error: any = new Error('nope')
        error.name = 'APIError'
        error.statusCode = 401
        throw error
      },
    })
    await assert.rejects(
      rotateAuthOAuthClientSecret(auth, 'cid'),
      (e) => name(e) === 'ForbiddenError'
    )
    assert.equal(tables.session.length, 0)
    tables.oauthClient[0].userId = null
    await assert.rejects(
      rotateAuthOAuthClientSecret(auth, 'cid'),
      (e) => name(e) === 'BadRequestError'
    )
    tables.oauthClient[0].clientSecret = null
    await assert.rejects(
      rotateAuthOAuthClientSecret(auth, 'cid'),
      (e) => name(e) === 'BadRequestError'
    )
  })
})
