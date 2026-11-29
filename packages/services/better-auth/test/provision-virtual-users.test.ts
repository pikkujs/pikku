import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { ResolvedVirtualUser } from '@pikku/core/services'
import { provisionVirtualUsers } from '../src/provision-virtual-users.js'

const ENVIRONMENTS = {
  local: {},
  prod: { production: true },
}

/** A declared virtual user, with the fields provisioning never reads defaulted. */
const virtualUser = (
  user: Pick<ResolvedVirtualUser, 'id' | 'name' | 'email' | 'roles'> &
    Partial<ResolvedVirtualUser>
): ResolvedVirtualUser => ({ goals: [], tags: [], runnable: true, ...user })

const VIRTUAL_USERS: Record<string, any> = {
  susan: {
    id: 'susan',
    name: 'Susan',
    email: 'susan@e2e.test',
    roles: ['report-viewer'],
  },
  mo: {
    id: 'mo',
    name: 'Mo',
    email: 'mo@e2e.test',
    roles: ['platform-admin'],
    disposition: 'accountable',
    environments: ['prod'],
  },
  target: {
    id: 'target',
    name: 'Target',
    email: 'target@e2e.test',
    roles: [],
  },
}

/**
 * A better-auth context over an in-memory user table, and a scope service over
 * an in-memory grant set — enough of both for the two questions provisioning
 * asks: does this address already belong to somebody, and does this account
 * already hold this role.
 */
const harness = (
  users: Array<Record<string, any>> = [],
  { withBanPlugin = true }: { withBanPlugin?: boolean } = {}
) => {
  const grants = new Map<string, Set<string>>()
  const scopeGrants = new Map<string, Set<string>>()
  const created: string[] = []
  const sessionsRevoked: string[] = []
  const byId = (userId: string) => users.find((u) => u.id === userId)
  const auth = async () =>
    ({
      $context: {
        hasPlugin: (id: string) => withBanPlugin && id === 'pikku-ban',
        adapter: {
          findMany: async ({ model, where }: any) => {
            assert.equal(model, 'user')
            return users.filter((u) =>
              (where ?? []).every((w: any) => u[w.field] === w.value)
            )
          },
        },
        internalAdapter: {
          findUserByEmail: async (email: string) => {
            const user = users.find((u) => u.email === email)
            return user ? { user } : null
          },
          findUserById: async (userId: string) => byId(userId) ?? null,
          createUser: async (values: Record<string, any>) => {
            const user: Record<string, any> = {
              id: `user-${users.length + 1}`,
              ...values,
            }
            users.push(user)
            created.push(user.email)
            return user
          },
          updateUser: async (userId: string, values: Record<string, any>) => {
            Object.assign(byId(userId)!, values)
          },
          deleteUserSessions: async (userId: string) => {
            sessionsRevoked.push(userId)
          },
        },
      },
    }) as any

  const scopeService = {
    listUserRoles: async (userId: string) => [...(grants.get(userId) ?? [])],
    addUserToRole: async (userId: string, role: string) => {
      const held = grants.get(userId) ?? new Set<string>()
      held.add(role)
      grants.set(userId, held)
    },
    listUserScopes: async (userId: string) => [
      ...(scopeGrants.get(userId) ?? []),
    ],
    addScopeToUser: async (userId: string, scope: string) => {
      const held = scopeGrants.get(userId) ?? new Set<string>()
      held.add(scope)
      scopeGrants.set(userId, held)
    },
  } as any

  const logs: string[] = []
  const logger = {
    info: (msg: string) => logs.push(msg),
    warn: (msg: string) => logs.push(msg),
  } as any

  const rolesOf = (email: string) => {
    const user = users.find((u) => u.email === email)
    return user ? [...(grants.get(user.id) ?? [])].sort() : []
  }

  const scopesOf = (email: string) => {
    const user = users.find((u) => u.email === email)
    return user ? [...(scopeGrants.get(user.id) ?? [])].sort() : []
  }

  return {
    auth,
    scopeService,
    logger,
    logs,
    users,
    created,
    rolesOf,
    scopesOf,
    sessionsRevoked,
  }
}

describe('provisionVirtualUsers', () => {
  test('creates each account as a virtual user and grants the roles it declares', async () => {
    const h = harness()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
    })

    assert.deepEqual(h.created.sort(), ['susan@e2e.test', 'target@e2e.test'])
    assert.deepEqual(h.rolesOf('susan@e2e.test'), ['report-viewer'])
    assert.ok(h.users.every((u) => u.virtualUser === true))
    assert.equal(result.created, 2)
    assert.equal(result.granted, 1)
  })

  test('grants the app a virtual user names as a scope', async () => {
    const h = harness()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: {
        staffer: virtualUser({
          id: 'staffer',
          name: 'Staffer',
          email: 'staffer@e2e.test',
          roles: ['report-viewer'],
          app: 'staff',
        }),
        shopper: virtualUser({
          id: 'shopper',
          name: 'Shopper',
          email: 'shopper@e2e.test',
          roles: [],
          app: 'portal',
        }),
      },
      environments: ENVIRONMENTS,
      environment: 'local',
    })

    assert.deepEqual(h.scopesOf('staffer@e2e.test'), ['app:staff'])
    assert.deepEqual(h.scopesOf('shopper@e2e.test'), ['app:portal'])
    assert.equal(result.appsGranted, 2)
  })

  // The single-frontend case, which is most of them: nothing named, nothing
  // granted, and no empty `app:` grant to explain to whoever reads the console.
  test('grants no app scope when no virtual user names one', async () => {
    const h = harness()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
    })

    assert.deepEqual(h.scopesOf('susan@e2e.test'), [])
    assert.equal(result.appsGranted, 0)
  })

  // Provisioning runs on every deploy, so re-granting has to be a no-op rather
  // than a second row.
  test('holds an app grant it has already applied', async () => {
    const h = harness()
    const virtualUsers = {
      staffer: virtualUser({
        id: 'staffer',
        name: 'Staffer',
        email: 'staffer@e2e.test',
        roles: [],
        app: 'staff',
      }),
    }
    const options = {
      virtualUsers,
      environments: ENVIRONMENTS,
      environment: 'local',
    }

    await provisionVirtualUsers(h, options)
    const result = await provisionVirtualUsers(h, options)

    assert.deepEqual(h.scopesOf('staffer@e2e.test'), ['app:staff'])
    assert.equal(result.appsGranted, 0)
    assert.equal(result.held, 1)
  })

  // The rule that decides who may run decides who is provisioned. `mo` names
  // production and nothing else, so `local` is not theirs.
  test('skips a virtual user that does not act in this environment', async () => {
    const h = harness()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
    })

    assert.ok(!h.created.includes('mo@e2e.test'))
    assert.equal(result.skipped.length, 1)
    assert.match(result.skipped[0]!, /virtual user 'mo'/)
  })

  test('provisions only the accountable virtual user into production', async () => {
    const h = harness()

    await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'prod',
    })

    assert.deepEqual(h.created, ['mo@e2e.test'])
    assert.deepEqual(h.rolesOf('mo@e2e.test'), ['platform-admin'])
  })

  // A deploy runs this on every boot, so the second one has to be a no-op
  // rather than a second account or a duplicate grant.
  test('running twice creates nothing new and grants nothing new', async () => {
    const h = harness()

    await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
    })
    const second = await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
    })

    assert.equal(second.created, 0)
    assert.equal(second.granted, 0)
    assert.equal(second.held, 1)
    assert.equal(h.users.length, 2)
  })

  // The one case where provisioning would hand a stranger's account an admin
  // grant.
  test('refuses an address held by a real user', async () => {
    const h = harness([{ id: 'a-real-person', email: 'susan@e2e.test' }])

    await assert.rejects(
      () =>
        provisionVirtualUsers(h, {
          virtualUsers: { susan: VIRTUAL_USERS.susan },
          environments: ENVIRONMENTS,
          environment: 'local',
        }),
      /is a real user here, not a virtual user/
    )
    assert.deepEqual(h.rolesOf('susan@e2e.test'), [])
  })

  // Nothing about an environment we cannot name is safe to assume, least of
  // all that it is not production.
  test('provisions nobody when no environment is resolved', async () => {
    const h = harness()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: undefined,
    })

    assert.deepEqual(h.created, [])
    assert.equal(result.skipped.length, 3)
  })

  test('a project with no virtual users never asks for the auth context', async () => {
    const logs: string[] = []
    const result = await provisionVirtualUsers(
      {
        auth: undefined as any,
        scopeService: {} as any,
        logger: { info: (m: string) => logs.push(m), warn: () => {} } as any,
      },
      { virtualUsers: {}, environments: ENVIRONMENTS, environment: 'local' }
    )

    assert.deepEqual(result, {
      created: 0,
      granted: 0,
      appsGranted: 0,
      held: 0,
      skipped: [],
      orphaned: [],
      banned: 0,
      unbanned: 0,
    })
    assert.deepEqual(logs, [])
  })

  test('a project with virtual users and no better-auth says so', async () => {
    await assert.rejects(
      () =>
        provisionVirtualUsers(
          {
            auth: undefined as any,
            scopeService: {} as any,
            logger: { info: () => {}, warn: () => {} } as any,
          },
          {
            virtualUsers: VIRTUAL_USERS,
            environments: ENVIRONMENTS,
            environment: 'local',
          }
        ),
      /requires better-auth to be wired/
    )
  })
})

describe('provisionVirtualUsers orphans', () => {
  const provisioned = async () => {
    const h = harness()
    await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
    })
    return h
  }

  test('reports an account no declared virtual user claims, and changes nothing', async () => {
    const h = await provisioned()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: { susan: VIRTUAL_USERS.susan },
      environments: ENVIRONMENTS,
      environment: 'local',
    })

    assert.deepEqual(result.orphaned, ['target@e2e.test'])
    assert.equal(result.banned, 0)
    assert.ok(h.users.every((u) => !u.banned))
    assert.match(h.logs.join('\n'), /no declared virtual user claims here/)
  })

  // Deployment logs are read by more people than the account list is, and they
  // are retained for longer. The count belongs in the warning; the addresses
  // belong in the return value, where an authorized caller can act on them.
  test('names the orphans to its caller, never to the log', async () => {
    const h = await provisioned()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: { susan: VIRTUAL_USERS.susan },
      environments: ENVIRONMENTS,
      environment: 'local',
    })

    assert.deepEqual(result.orphaned, ['target@e2e.test'])
    for (const email of result.orphaned) {
      assert.ok(
        !h.logs.join('\n').includes(email),
        `${email} reached the deployment log`
      )
    }
  })

  test("orphans: 'ban' shuts the account and revokes its sessions", async () => {
    const h = await provisioned()

    const result = await provisionVirtualUsers(h, {
      virtualUsers: { susan: VIRTUAL_USERS.susan },
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    assert.equal(result.banned, 1)
    const target = h.users.find((u) => u.email === 'target@e2e.test')!
    assert.equal(target.banned, true)
    assert.match(target.banReason, /No declared virtual user claims/)
    assert.ok(h.sessionsRevoked.includes(target.id))
  })

  // The row, its grants and its history all survive — that is the whole reason
  // this is a ban and not a delete.
  test('a ban keeps the account and its grants', async () => {
    const h = await provisioned()

    await provisionVirtualUsers(h, {
      virtualUsers: {},
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    assert.equal(h.users.length, 2)
    assert.deepEqual(h.rolesOf('susan@e2e.test'), ['report-viewer'])
  })

  test('a virtual user that came back has its ban lifted', async () => {
    const h = await provisioned()
    await provisionVirtualUsers(h, {
      virtualUsers: { susan: VIRTUAL_USERS.susan },
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    const result = await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    assert.equal(result.unbanned, 1)
    assert.equal(result.created, 0)
    const target = h.users.find((u) => u.email === 'target@e2e.test')!
    assert.equal(target.banned, false)
  })

  // Banning is idempotent: a second boot must not re-ban and re-report.
  test('banning twice bans nothing new', async () => {
    const h = await provisioned()
    await provisionVirtualUsers(h, {
      virtualUsers: { susan: VIRTUAL_USERS.susan },
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    const result = await provisionVirtualUsers(h, {
      virtualUsers: { susan: VIRTUAL_USERS.susan },
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    assert.equal(result.banned, 0)
    assert.deepEqual(result.orphaned, ['target@e2e.test'])
  })

  // A virtual user pinned to production has no business holding a signable account
  // on staging, and the endpoint would not stop it.
  test('a virtual user that may not act here is an orphan here', async () => {
    const h = harness([
      { id: 'legacy', email: 'mo@e2e.test', virtualUser: true, banned: false },
    ])

    const result = await provisionVirtualUsers(h, {
      virtualUsers: VIRTUAL_USERS,
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    assert.deepEqual(result.orphaned, ['mo@e2e.test'])
    assert.equal(h.users.find((u) => u.email === 'mo@e2e.test')!.banned, true)
  })

  test('a real user is never an orphan, because they are never a virtual user', async () => {
    const h = harness([{ id: 'a-real-person', email: 'someone@corp.test' }])

    const result = await provisionVirtualUsers(h, {
      virtualUsers: { target: VIRTUAL_USERS.target },
      environments: ENVIRONMENTS,
      environment: 'local',
      orphans: 'ban',
    })

    assert.deepEqual(result.orphaned, [])
    assert.equal(
      h.users.find((u) => u.id === 'a-real-person')!.banned,
      undefined
    )
  })

  test("orphans: 'ban' without the ban plugin says so rather than writing a column that does not exist", async () => {
    const h = harness([], { withBanPlugin: false })

    await assert.rejects(
      () =>
        provisionVirtualUsers(h, {
          virtualUsers: VIRTUAL_USERS,
          environments: ENVIRONMENTS,
          environment: 'local',
          orphans: 'ban',
        }),
      /needs the ban\(\) plugin wired/
    )
  })
})
