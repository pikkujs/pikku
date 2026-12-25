import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import { listUsers } from '../../src/functions/list-users.function.js'

type Row = Record<string, any>

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

type Clause = { field: string; operator?: string; value: any }

/**
 * Only the operators the function is allowed to use. Anything else throws
 * rather than guessing, which is what pins the query away from `ne` on a
 * nullable marker column — the shape that empties the directory on a host
 * whose migration left `virtualUser` NULL.
 */
const matches = (row: Row, where: Clause[]) =>
  where.every((clause) => {
    const value = row[clause.field]
    switch (clause.operator ?? 'eq') {
      case 'eq':
        return value === clause.value
      case 'contains':
        return typeof value === 'string' && value.includes(clause.value)
      case 'ends_with':
        return typeof value === 'string' && value.endsWith(clause.value)
      case 'not_in':
        // What Postgres does with a `uuid` column, and with an empty list.
        if (clause.value.length === 0) {
          throw new Error('syntax error at or near ")"')
        }
        if (
          UUID.test(value) &&
          !clause.value.every((id: string) => UUID.test(id))
        ) {
          throw new Error('invalid input syntax for type uuid')
        }
        return !(clause.value as any[]).includes(value)
      case 'in':
        return (clause.value as any[]).includes(value)
      default:
        throw new Error(`unsupported operator: ${clause.operator}`)
    }
  })

type FakeOptions = {
  /** Marker columns the host's plugins declared. */
  declared?: string[]
  additionalFields?: Record<string, any>
  /** Rows of the other tables (`session`, `twoFactor`, `member` ...), by model. */
  tables?: Record<string, Row[]>
  /** Plugin ids the instance was built with. */
  plugins?: string[]
}

const fakeAuth = (
  rows: Row[],
  {
    declared = ['virtualUser'],
    additionalFields = {},
    tables = {},
    plugins = [],
  }: FakeOptions = {}
) =>
  (async () => ({
    $context: Promise.resolve({
      options: {
        user: { additionalFields },
        plugins: plugins.map((id) => ({ id })),
      },
      tables: {
        user: {
          fields: Object.fromEntries(
            [...declared, 'email', 'name'].map((name) => [name, {}])
          ),
        },
      },
      adapter: {
        findMany: async ({ model, where = [], limit, offset, sortBy }: any) => {
          const source = model === 'user' ? rows : (tables[model] ?? [])
          let found = source.filter((row) => matches(row, where))
          if (sortBy) {
            found = [...found].sort((a, b) =>
              sortBy.direction === 'desc'
                ? Number(b[sortBy.field]) - Number(a[sortBy.field])
                : Number(a[sortBy.field]) - Number(b[sortBy.field])
            )
          }
          return found.slice(
            offset ?? 0,
            (offset ?? 0) + (limit ?? found.length)
          )
        },
        count: async ({ where = [] }: any) =>
          rows.filter((row) => matches(row, where)).length,
      },
    }),
  })) as any

/** `createdAt` doubles as the sort key, so newest is simply highest. */
const person = (id: string, createdAt: number, extra: Row = {}) => ({
  id,
  email: `${id}@example.com`,
  createdAt,
  ...extra,
})

const call = (
  services: any,
  data: any = {},
  session: any = { scopes: ['*'] }
) => (listUsers as any).func(services, data, { session })

describe('admin listUsers — who is in the directory', () => {
  test('leaves out virtual users, .internal service accounts and the platform principal', async () => {
    const auth = fakeAuth([
      person('alice', 3),
      person('bot', 2, { virtualUser: true }),
      person('operator', 1, { email: 'operator-1@host.internal' }),
      person('pikku-platform', 0, { email: 'platform@pikku.internal' }),
    ])

    const { users, total } = await call({ auth })

    assert.deepEqual(
      users.map((user: Row) => user.id),
      ['alice']
    )
    assert.equal(total, 1, 'total counts people, not rows')
  })

  test('compares ids only with ids from the table, so uuid ids work on Postgres', async () => {
    const id = (n: number) => `0c502251-a13c-4c1b-bf5e-7becea50472${n}`
    const people = [person(id(1), 2), person(id(2), 1)]
    const platform = person(id(3), 0, { email: 'platform@pikku.internal' })

    for (const rows of [people, [...people, platform]]) {
      const { users, total } = await call({ auth: fakeAuth(rows) })
      assert.deepEqual(
        users.map((user: Row) => user.id),
        [id(1), id(2)]
      )
      assert.equal(total, 2)
    }
  })

  test('does not query a marker column the host never declared', async () => {
    const auth = fakeAuth([person('alice', 1)], { declared: [] })

    const { users } = await call({ auth })

    assert.deepEqual(
      users.map((user: Row) => user.id),
      ['alice']
    )
  })

  test('answers nothing at all without better-auth', async () => {
    const result = await call({ auth: undefined })
    assert.deepEqual(result.users, [])
    assert.equal(result.total, 0)
    assert.equal(result.features.organizations, false)
  })
})

describe('admin listUsers — paging', () => {
  const directory = [
    person('a', 5),
    person('bot', 4, { virtualUser: true }),
    person('b', 3),
    person('c', 2),
    person('d', 1),
  ]

  test('fills a page with people, not with rows it then drops', async () => {
    const { users } = await call({ auth: fakeAuth(directory) }, { limit: 2 })

    assert.deepEqual(
      users.map((user: Row) => user.id),
      ['a', 'b']
    )
  })

  test('offset skips people, so no one lands on two pages', async () => {
    const auth = fakeAuth(directory)

    const first = await call({ auth }, { limit: 2, offset: 0 })
    const second = await call({ auth }, { limit: 2, offset: 2 })

    assert.deepEqual(
      [...first.users, ...second.users].map((user: Row) => user.id),
      ['a', 'b', 'c', 'd']
    )
  })

  test('total is the whole match, not the page', async () => {
    const { users, total } = await call(
      { auth: fakeAuth(directory) },
      { limit: 2 }
    )

    assert.equal(users.length, 2)
    assert.equal(total, 4)
  })

  test('newest first', async () => {
    const { users } = await call({
      auth: fakeAuth([person('old', 1), person('new', 9), person('mid', 5)]),
    })

    assert.deepEqual(
      users.map((user: Row) => user.id),
      ['new', 'mid', 'old']
    )
  })

  test('search narrows the page and the total together', async () => {
    const auth = fakeAuth([
      person('alice', 3),
      { id: 'bob', email: 'bob@other.org', createdAt: 2 },
    ])

    const { users, total } = await call({ auth }, { search: 'example.com' })

    assert.deepEqual(
      users.map((user: Row) => user.id),
      ['alice']
    )
    assert.equal(total, 1)
  })
})

describe('admin listUsers — roles', () => {
  const auth = () => fakeAuth([person('alice', 2), person('bob', 1)])

  const fakeScopeService = (
    byUser: Record<string, string[]>,
    calls: string[][] = []
  ) => ({
    listRolesForUsers: async (userIds: string[]) => {
      calls.push(userIds)
      return Object.fromEntries(userIds.map((id) => [id, byUser[id] ?? []]))
    },
  })

  test('are left out unless asked for', async () => {
    const calls: string[][] = []
    const { users } = await call({
      auth: auth(),
      scopeService: fakeScopeService({}, calls),
    })

    assert.equal(users[0].roles, undefined)
    assert.deepEqual(
      calls,
      [],
      'a directory nobody asked roles for costs no query'
    )
  })

  test('come back in one query for the whole page', async () => {
    const calls: string[][] = []
    const { users } = await call(
      {
        auth: auth(),
        scopeService: fakeScopeService({ alice: ['admin'] }, calls),
      },
      { includeRoles: true }
    )

    assert.deepEqual(calls, [['alice', 'bob']], 'one call, not one per user')
    assert.deepEqual(users[0].roles, ['admin'])
    assert.deepEqual(users[1].roles, [], 'no roles is empty, not missing')
  })

  test('are refused without admin:scopes:read', async () => {
    await assert.rejects(
      () =>
        call(
          { auth: auth(), scopeService: fakeScopeService({}) },
          { includeRoles: true },
          { scopes: ['admin:users:list'] }
        ),
      /admin:scopes:read/
    )
  })

  test('the directory itself needs no scope beyond its own', async () => {
    const { users } = await call(
      { auth: auth() },
      {},
      { scopes: ['admin:users:list'] }
    )

    assert.equal(users.length, 2)
  })

  test('a host with no scope service simply reports none', async () => {
    const { users } = await call({ auth: auth() }, { includeRoles: true })

    assert.equal(users[0].roles, undefined)
  })
})

describe('admin listUsers — the host own columns', () => {
  test('reports the additional fields it declared', async () => {
    const auth = fakeAuth(
      [person('alice', 1, { displayName: 'Alice', avatarUrl: null })],
      {
        additionalFields: {
          displayName: { type: 'string' },
          avatarUrl: { type: 'string' },
        },
      }
    )

    const { users } = await call({ auth })

    assert.deepEqual(users[0].fields, { displayName: 'Alice' })
  })

  test('withholds one marked returned: false', async () => {
    const auth = fakeAuth([person('alice', 1, { inviteToken: 'secret' })], {
      additionalFields: { inviteToken: { type: 'string', returned: false } },
    })

    const { users } = await call({ auth })

    assert.equal(users[0].fields, undefined)
  })

  test('says nothing at all when the host declared none', async () => {
    const { users } = await call({ auth: fakeAuth([person('alice', 1)]) })

    assert.equal(users[0].fields, undefined)
  })
})

describe('admin listUsers — people', () => {
  const NOW = Date.now()
  const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()
  const HOUR = 60 * 60 * 1000
  const DAY = 24 * HOUR

  const directory = () =>
    fakeAuth(
      [
        person('pia', 9, { name: 'Pia Partner', username: 'pia' }),
        person('sam', 8, { name: 'Sam Support', twoFactorEnabled: true }),
        person('bea', 7, {
          name: 'Bea Bookkeeper',
          lastLoginMethod: 'passkey',
        }),
        person('bot', 6, {
          name: 'billing-bot',
          machineUser: true,
          machineOwnerId: 'pia',
        }),
        person('guest', 5, { name: 'Guest 7f3a', isAnonymous: true }),
        person('paused', 4, { banned: true }),
      ],
      {
        plugins: ['two-factor', 'anonymous', 'pikku-machine-user'],
        tables: {
          session: [
            { userId: 'pia', createdAt: NOW - 5 * DAY, updatedAt: NOW },
            {
              userId: 'sam',
              createdAt: NOW - 20 * DAY,
              updatedAt: NOW - 20 * DAY,
            },
            {
              userId: 'guest',
              createdAt: NOW - 2 * DAY,
              updatedAt: NOW - 2 * DAY,
            },
          ],
          twoFactor: [{ userId: 'sam', lockedUntil: NOW + HOUR }],
        },
      }
    )

  const services = (policy?: unknown) => ({
    auth: directory(),
    variables: {
      has: async () => policy !== undefined,
      get: async () => policy,
    },
    scopeService: {
      listRolesForUsers: async (ids: string[]) =>
        Object.fromEntries(
          ids.map((id) => [
            id,
            id === 'pia' ? ['partner'] : id === 'bea' ? ['bookkeeper'] : [],
          ])
        ),
    },
  })

  test('tells people, bots and guests apart, with the bot owner named', async () => {
    const { users } = await call(services(), { filter: {} })
    const by = Object.fromEntries(users.map((u: Row) => [u.id, u]))
    assert.equal(by.pia.kind, 'person')
    assert.equal(by.bot.kind, 'bot')
    assert.equal(by.bot.ownerId, 'pia')
    assert.equal(by.bot.ownerName, 'Pia Partner')
    assert.equal(by.guest.kind, 'guest')
  })

  test('sign-in time is the newest session, lockout only while in force', async () => {
    const { users } = await call(services())
    const by = Object.fromEntries(users.map((u: Row) => [u.id, u]))
    assert.equal(
      by.pia.lastSignedInAt,
      iso(0).slice(0, 20) + by.pia.lastSignedInAt.slice(20)
    )
    assert.ok(by.sam.lockedUntil)
    assert.equal(by.sam.twoFactorEnabled, true)
    assert.equal(by.bea.lastSignedInAt, undefined)
  })

  test('the policy decides who must use two-step, by role', async () => {
    const { users } = await call(
      services({
        twoFactor: { required: { roles: ['partner', 'bookkeeper'] } },
      })
    )
    const by = Object.fromEntries(users.map((u: Row) => [u.id, u]))
    assert.equal(by.pia.mustUseTwoFactor, true)
    assert.equal(by.bea.mustUseTwoFactor, true)
    assert.equal(by.sam.mustUseTwoFactor, false)
    assert.equal(by.bot.mustUseTwoFactor, false, 'machines never need it')
  })

  test('counts cover the whole directory, whatever the search', async () => {
    const { counts, users, total } = await call(
      services({ twoFactor: { required: 'everyone' } }),
      { includeCounts: true, search: 'pia' }
    )
    assert.equal(total, 1)
    assert.equal(users[0].id, 'pia')
    assert.deepEqual(counts, {
      everyone: 6,
      thisWeek: 2,
      lockedOut: 1,
      paused: 1,
      // pia, bea, paused: persons without two-step (sam has it)
      needTwoFactor: 3,
      guests: 1,
      bots: 1,
    })
  })

  test('filters by kind, role, sign-in method and state', async () => {
    const ids = async (filter: any) =>
      (await call(services(), { filter })).users.map((u: Row) => u.id)
    assert.deepEqual(await ids({ kind: 'bot' }), ['bot'])
    assert.deepEqual(await ids({ role: 'bookkeeper' }), ['bea'])
    assert.deepEqual(await ids({ signedInWith: 'passkey' }), ['bea'])
    assert.deepEqual(await ids({ state: 'lockedOut' }), ['sam'])
    assert.deepEqual(await ids({ state: 'paused' }), ['paused'])
    assert.deepEqual(await ids({ state: 'activeThisWeek' }), ['pia', 'guest'])
  })

  test('search matches name and username, not only email', async () => {
    const found = async (search: string) =>
      (await call(services(), { search })).users.map((u: Row) => u.id)
    assert.deepEqual(await found('Support'), ['sam'])
    assert.deepEqual(await found('billing'), ['bot'])
  })

  test('reports which plugins the instance has', async () => {
    const { features } = await call(services())
    assert.equal(features.twoFactor, true)
    assert.equal(features.anonymous, true)
    assert.equal(features.machineUsers, true)
    assert.equal(features.organizations, false)
  })

  test('counts leave out guests and bots when those are not wired', async () => {
    const { counts } = await call(
      { auth: fakeAuth([person('a', 1)]) },
      { includeCounts: true }
    )
    assert.equal(counts.guests, undefined)
    assert.equal(counts.bots, undefined)
    assert.equal(counts.everyone, 1)
  })
})

describe('admin — typed errors and the scopes feature', () => {
  test('listUsers says whether the app has a scope service', async () => {
    const without = await call({ auth: fakeAuth([person('a', 1)]) })
    assert.equal(without.features.scopes, false)
    const withScopes = await call({
      auth: fakeAuth([person('a', 1)]),
      scopeService: { listRolesForUsers: async () => ({}) },
    })
    assert.equal(withScopes.features.scopes, true)
  })

  test('granting roles without a scope service is a 501, not a 500', async () => {
    const { createMachineUser } =
      await import('../../src/functions/create-machine-user.function.js')
    const { NotImplementedError } = await import('@pikku/core/errors')
    let thrown: any
    await assert.rejects(
      (createMachineUser as any).func(
        { auth: undefined, scopeService: undefined },
        { name: 'bot', ownerId: 'u1', roles: ['auditor'] },
        { session: { scopes: ['*'] } }
      ),
      (error: any) => {
        assert.equal(error.constructor.name, 'NotImplementedError')
        assert.match(error.message, /no scope service/)
        thrown = error
        return true
      }
    )
    assert.ok(thrown instanceof NotImplementedError, 'answers 501')
  })
})
