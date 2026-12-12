import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import { createMachineUser } from '../../src/functions/create-machine-user.function.js'
import { createUserApiKey } from '../../src/functions/create-user-api-key.function.js'
import { listUsers } from '../../src/functions/list-users.function.js'
import { variableSet } from '../../src/functions/variable-set.function.js'
import { setSignInPolicy } from '../../src/functions/set-sign-in-policy.function.js'

const run = (
  fn: any,
  services: any,
  data: any,
  scopes: string[],
  userId = 'op'
) => fn.func(services, data, { session: { userId, scopes } })
const name = (e: any) => e?.constructor?.name

/** A better-auth stand-in with one person (`pia`), one machine user and the plugins asked for. */
const fakeAuth = (extra: Record<string, any> = {}) => {
  const users: any[] = [
    { id: 'pia', email: 'pia@x' },
    { id: 'bot', email: 'bot@x', machineUser: true },
    ...(extra.users ?? []),
  ]
  const created: any[] = []
  return {
    users,
    created,
    auth: async () => ({
      api: {
        createApiKey: async (a: any) => ({
          id: 'k',
          key: 'secret',
          start: 's',
          a,
        }),
      },
      $context: Promise.resolve({
        options: {
          plugins: [{ id: 'pikku-machine-user' }, { id: 'api-key' }],
          user: {},
        },
        tables: { user: { fields: {} } },
        adapter: {
          findOne: async () => null,
          findMany: async () => [],
          count: async () => 0,
        },
        internalAdapter: {
          findUserById: async (id: string) =>
            users.find((u) => u.id === id) ?? null,
          createUser: async (data: any) => {
            const user = { id: `new-${users.length}`, ...data }
            users.push(user)
            created.push(user)
            return user
          },
          deleteUser: async (id: string) => {
            users.splice(
              users.findIndex((u) => u.id === id),
              1
            )
          },
        },
      }),
    }),
  }
}

describe('createMachineUser roles', () => {
  const scopeService = (calls: any[], fail = false) => ({
    listRoles: async () => [{ name: 'auditor' }, { name: 'support' }],
    removeUserFromRole: async () => {},
    addUserToRole: async (userId: string, role: string, grantedBy?: string) => {
      if (fail && role === 'support') throw new Error('grant failed')
      calls.push([userId, role, grantedBy])
    },
  })

  test('without roles it needs only admin:users:machine', async () => {
    const { auth } = fakeAuth()
    const out = await run(
      createMachineUser,
      { auth, scopeService: undefined },
      { name: 'Bot', ownerId: 'pia' },
      ['admin:users:machine']
    )
    assert.ok(out.userId)
  })

  test('roles need admin:scopes:manage, checked before anything is created', async () => {
    const { auth, created } = fakeAuth()
    await assert.rejects(
      run(
        createMachineUser,
        { auth, scopeService: scopeService([]) },
        { name: 'Bot', ownerId: 'pia', roles: ['auditor'] },
        ['admin:users:machine']
      ),
      (e: any) => name(e) === 'MissingScopeError'
    )
    assert.equal(created.length, 0)
  })

  test('an unknown role is refused before the user exists', async () => {
    const { auth, created } = fakeAuth()
    await assert.rejects(
      run(
        createMachineUser,
        { auth, scopeService: scopeService([]) },
        { name: 'Bot', ownerId: 'pia', roles: ['root'] },
        ['admin:users:machine', 'admin:scopes:manage']
      ),
      (e: any) =>
        name(e) === 'BadRequestError' && /Unknown role: root/.test(e.message)
    )
    assert.equal(created.length, 0)
  })

  test('roles are granted by the caller, and a failed grant leaves no account behind', async () => {
    const calls: any[] = []
    const ok = fakeAuth()
    const out = await run(
      createMachineUser,
      { auth: ok.auth, scopeService: scopeService(calls) },
      { name: 'Bot', ownerId: 'pia', roles: ['auditor'] },
      ['admin:users:machine', 'admin:scopes:manage'],
      'caller'
    )
    assert.deepEqual(calls, [[out.userId, 'auditor', 'caller']])
    const bad = fakeAuth()
    await assert.rejects(
      run(
        createMachineUser,
        { auth: bad.auth, scopeService: scopeService([], true) },
        { name: 'Bot', ownerId: 'pia', roles: ['auditor', 'support'] },
        ['admin:users:machine', 'admin:scopes:manage']
      )
    )
    assert.equal(
      bad.users.filter((u) => u.machineUser && u.id !== 'bot').length,
      0
    )
  })

  test('without a scope service, roles are a 501', async () => {
    const { auth } = fakeAuth()
    await assert.rejects(
      run(
        createMachineUser,
        { auth, scopeService: undefined },
        { name: 'Bot', ownerId: 'pia', roles: ['auditor'] },
        ['admin:users:machine', 'admin:scopes:manage']
      ),
      (e: any) => name(e) === 'NotImplementedError'
    )
  })
})

describe('createUserApiKey and machine users with rights', () => {
  const scopes = (roles: string[], direct: string[] = []) => ({
    listUserRoles: async () => roles,
    listUserScopes: async () => direct,
  })

  test('a machine user that holds a role or a direct scope needs admin:scopes:manage', async () => {
    const { auth } = fakeAuth()
    await assert.rejects(
      run(
        createUserApiKey,
        { auth, scopeService: scopes(['admin']) },
        { userId: 'bot', name: 'k' },
        ['admin:users:keys']
      ),
      (e: any) => name(e) === 'MissingScopeError'
    )
    await assert.rejects(
      run(
        createUserApiKey,
        { auth, scopeService: scopes([], ['billing:read']) },
        { userId: 'bot', name: 'k' },
        ['admin:users:keys']
      ),
      (e: any) => name(e) === 'MissingScopeError'
    )
  })

  test('a machine user with nothing to escalate to, or a caller with admin:scopes:manage, is fine', async () => {
    const { auth } = fakeAuth()
    assert.equal(
      (
        await run(
          createUserApiKey,
          { auth, scopeService: scopes([]) },
          { userId: 'bot', name: 'k' },
          ['admin:users:keys']
        )
      ).key,
      'secret'
    )
    assert.equal(
      (
        await run(
          createUserApiKey,
          { auth, scopeService: scopes(['admin']) },
          { userId: 'bot', name: 'k' },
          ['admin:users:keys', 'admin:scopes:manage']
        )
      ).key,
      'secret'
    )
  })

  test('a failed grant takes back the grants already made', async () => {
    const removed: any[] = []
    const { auth, users } = fakeAuth()
    await assert.rejects(
      run(
        createMachineUser,
        {
          auth,
          scopeService: {
            listRoles: async () => [{ name: 'auditor' }, { name: 'support' }],
            addUserToRole: async (_u: string, role: string) => {
              if (role === 'support') throw new Error('grant failed')
            },
            removeUserFromRole: async (u: string, role: string) =>
              void removed.push([u, role]),
          },
        },
        { name: 'Bot', ownerId: 'pia', roles: ['auditor', 'support'] },
        ['admin:users:machine', 'admin:scopes:manage']
      )
    )
    assert.deepEqual(
      removed.map((r) => r[1]),
      ['auditor']
    )
    assert.equal(users.filter((u) => u.machineUser && u.id !== 'bot').length, 0)
  })
})

describe('createUserApiKey', () => {
  test("a machine user's key and the caller's own need only admin:users:keys", async () => {
    const { auth } = fakeAuth()
    assert.equal(
      (
        await run(
          createUserApiKey,
          {
            auth,
            scopeService: {
              listUserRoles: async () => [],
              listUserScopes: async () => [],
            },
          },
          { userId: 'bot', name: 'k' },
          ['admin:users:keys']
        )
      ).key,
      'secret'
    )
    assert.equal(
      (
        await run(
          createUserApiKey,
          { auth },
          { userId: 'pia', name: 'k' },
          ['admin:users:keys'],
          'pia'
        )
      ).key,
      'secret'
    )
  })

  test('a key for anyone else is their identity, so it needs admin:scopes:manage', async () => {
    const { auth } = fakeAuth()
    await assert.rejects(
      run(createUserApiKey, { auth }, { userId: 'pia', name: 'k' }, [
        'admin:users:keys',
      ]),
      (e: any) => name(e) === 'MissingScopeError'
    )
    assert.equal(
      (
        await run(createUserApiKey, { auth }, { userId: 'pia', name: 'k' }, [
          'admin:users:keys',
          'admin:scopes:manage',
        ])
      ).key,
      'secret'
    )
  })
})

describe('listUsers filter.role', () => {
  test('naming a role needs admin:scopes:read, like asking for roles', async () => {
    const { auth } = fakeAuth()
    await assert.rejects(
      run(
        listUsers,
        { auth, scopeService: undefined },
        { filter: { role: 'partner' } },
        ['admin:users:list']
      ),
      (e: any) => name(e) === 'MissingScopeError'
    )
  })
})

describe('setSignInPolicy', () => {
  test('is stored as JSON in the variable', async () => {
    const stored: Record<string, unknown> = {}
    const variables = {
      set: async (k: string, v: unknown) => void (stored[k] = v),
    }
    const out = await run(
      setSignInPolicy,
      { variables },
      { policy: { twoFactor: { required: 'everyone' } } },
      ['admin:signin:manage']
    )
    assert.deepEqual(out, { twoFactor: { required: 'everyone' } })
    assert.equal(
      stored.PIKKU_SIGN_IN_POLICY,
      '{"twoFactor":{"required":"everyone"}}'
    )
  })

  test('an addon wired without globalVariables answers 501 naming the fix, not a 500', async () => {
    const variables = {
      set: () => {
        throw new Error('set is not allowed in scoped variables service')
      },
    }
    await assert.rejects(
      run(
        setSignInPolicy,
        { variables },
        { policy: { twoFactor: { required: 'none' } } },
        ['admin:signin:manage']
      ),
      (e: any) =>
        name(e) === 'NotImplementedError' && /globalVariables/.test(e.message)
    )
  })

  test('a bad policy is refused as input', async () => {
    await assert.rejects(
      run(
        setSignInPolicy,
        { variables: { set: async () => {} } },
        { policy: { twoFactor: { required: 'some' } } },
        ['admin:signin:manage']
      ),
      (e: any) => name(e) === 'BadRequestError'
    )
  })
})

describe('variableSet and the sign-in policy', () => {
  test('the policy variable is only set through setSignInPolicy', async () => {
    const stored: Record<string, unknown> = {}
    const variables = {
      set: async (k: string, v: unknown) => void (stored[k] = v),
    }
    await assert.rejects(
      run(
        variableSet,
        { variables },
        { variableId: 'PIKKU_SIGN_IN_POLICY', value: 'junk' },
        ['admin:variables:write']
      ),
      (e: any) =>
        name(e) === 'BadRequestError' && /setSignInPolicy/.test(e.message)
    )
    assert.deepEqual(stored, {})
    await run(variableSet, { variables }, { variableId: 'OTHER', value: 1 }, [
      'admin:variables:write',
    ])
    assert.equal(stored.OTHER, 1)
  })
})
