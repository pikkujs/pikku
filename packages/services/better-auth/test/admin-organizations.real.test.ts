import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  setAuthOrganizationMemberLimit,
  addAuthOrganizationMember,
  addAuthTeamMember,
  createAuthOrganization,
  createAuthTeam,
  deleteAuthOrganization,
  deleteAuthTeam,
  inviteToAuthOrganization,
  hasRealTransactions,
  removeAuthOrganizationMember,
} from '../src/admin-organizations.js'
import { realAuth } from './helpers/real-auth.js'

const name = (e: any) => e?.constructor?.name

for (const teams of [false, true]) {
  describe(`against a real better-auth, teams ${teams ? 'on' : 'off'}`, () => {
    const setup = async (org: Record<string, any> = {}) => {
      const real = await realAuth({ teams, org })
      const pia = await real.makeUser('pia')
      const dario = await real.makeUser('dario')
      const organizationId = await createAuthOrganization(real.auth, {
        name: 'Org',
        slug: 'org',
        ownerId: pia.id,
      })
      await addAuthOrganizationMember(real.auth, {
        organizationId,
        userId: dario.id,
        role: 'member',
      })
      return { ...real, pia, dario, organizationId }
    }

    test('removing a member works', async () => {
      const { auth, db, dario, organizationId } = await setup()
      await removeAuthOrganizationMember(auth, {
        organizationId,
        userId: dario.id,
      })
      assert.equal(db.member.length, 1)
    })

    test('deleting an organization takes everything of it, and clears active ids on sessions', async () => {
      const { auth, db, ctx, pia, organizationId } = await setup()
      const session = await ctx.internalAdapter.createSession(pia.id)
      await ctx.adapter.update({
        model: 'session',
        where: [{ field: 'id', value: session.id }],
        update: { activeOrganizationId: organizationId },
      })
      await inviteToAuthOrganization(auth, {
        organizationId,
        email: 'n@x.example',
        role: 'member',
      })
      await deleteAuthOrganization(auth, organizationId)
      assert.equal(db.organization.length, 0)
      assert.equal(db.member.length, 0)
      assert.equal(db.invitation.length, 0)
      assert.equal(db.session[0].activeOrganizationId ?? null, null)
    })

    test('an app that refuses organization deletion is respected', async () => {
      const { auth, organizationId } = await setup({
        disableOrganizationDeletion: true,
      })
      await assert.rejects(
        deleteAuthOrganization(auth, organizationId),
        (e) => name(e) === 'ForbiddenError'
      )
    })

    test('creating a team needs teams on', async () => {
      const { auth, organizationId } = await setup()
      if (!teams) {
        await assert.rejects(
          createAuthTeam(auth, { organizationId, name: 'Ops' }),
          (e) => name(e) === 'NotImplementedError'
        )
      } else {
        assert.ok(await createAuthTeam(auth, { organizationId, name: 'Ops' }))
      }
    })
  })
}

describe('teams on: deleting', () => {
  test('a team leaves its people in the organization, its invitations without a team, and clears sessions', async () => {
    const real = await realAuth({ teams: true })
    const pia = await real.makeUser('pia')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    const extra = await createAuthTeam(real.auth, {
      organizationId,
      name: 'Ops',
    })
    await addAuthTeamMember(real.auth, { teamId: extra, userId: pia.id })
    const { invitationId } = await inviteToAuthOrganization(real.auth, {
      organizationId,
      email: 'n@x.example',
      role: 'member',
      teamId: extra,
    })
    const session = await real.ctx.internalAdapter.createSession(pia.id)
    await real.ctx.adapter.update({
      model: 'session',
      where: [{ field: 'id', value: session.id }],
      update: { activeTeamId: extra },
    })
    await deleteAuthTeam(real.auth, extra)
    assert.ok(!real.db.team.some((t) => t.id === extra))
    assert.equal(real.db.member.length, 1)
    assert.ok(!real.db.teamMember.some((m) => m.teamId === extra))
    assert.equal(
      real.db.invitation.find((i) => i.id === invitationId)!.teamId ?? null,
      null
    )
    assert.equal(real.db.session[0].activeTeamId ?? null, null)
  })

  test('with default options the last team cannot be deleted; allowRemovingAllTeams lets it go', async () => {
    const kept = await realAuth({ teams: true })
    const pia = await kept.makeUser('pia')
    const organizationId = await createAuthOrganization(kept.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    const only = kept.db.team[0].id
    await assert.rejects(
      deleteAuthTeam(kept.auth, only),
      (e) => name(e) === 'ConflictError'
    )
    const open = await realAuth({
      teams: true,
      org: { teams: { enabled: true, allowRemovingAllTeams: true } },
    })
    const owner = await open.makeUser('pia')
    await createAuthOrganization(open.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: owner.id,
    })
    await deleteAuthTeam(open.auth, open.db.team[0].id)
    assert.equal(open.db.team.length, 0)
    void organizationId
  })

  test('an invitation into several teams keeps the others when one is deleted', async () => {
    const real = await realAuth({
      teams: true,
      org: { teams: { enabled: true, allowRemovingAllTeams: true } },
    })
    const pia = await real.makeUser('pia')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    const t1 = await createAuthTeam(real.auth, { organizationId, name: 'A' })
    const t2 = await createAuthTeam(real.auth, { organizationId, name: 'B' })
    real.db.invitation.push({
      id: 'multi',
      organizationId,
      email: 'm@x.example',
      role: 'member',
      status: 'pending',
      teamId: `${t1},${t2}`,
      inviterId: pia.id,
      expiresAt: new Date(Date.now() + 1e6),
      createdAt: new Date(),
    })
    real.db.invitation.push({
      id: 'solo',
      organizationId,
      email: 's@x.example',
      role: 'member',
      status: 'pending',
      teamId: t1,
      inviterId: pia.id,
      expiresAt: new Date(Date.now() + 1e6),
      createdAt: new Date(),
    })
    await deleteAuthTeam(real.auth, t1)
    assert.equal(real.db.invitation.find((i) => i.id === 'multi')!.teamId, t2)
    assert.equal(
      real.db.invitation.find((i) => i.id === 'solo')!.teamId ?? null,
      null
    )
  })
})

describe('races, hooks and rollback on a real better-auth', () => {
  test('two adds of the same person leave exactly one row', async () => {
    const { auth, db, makeUser, ctx } = await realAuth({ teams: false })
    const pia = await makeUser('pia')
    const dario = await makeUser('dario')
    const organizationId = await createAuthOrganization(auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    const results = await Promise.allSettled([
      addAuthOrganizationMember(auth, {
        organizationId,
        userId: dario.id,
        role: 'member',
      }),
      addAuthOrganizationMember(auth, {
        organizationId,
        userId: dario.id,
        role: 'member',
      }),
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(db.member.filter((m) => m.userId === dario.id).length, 1)
    void ctx
  })

  test('two adds for the last seat leave one of them, and the seat count holds', async () => {
    const { auth, db, makeUser, ctx } = await realAuth({ teams: false })
    const pia = await makeUser('pia')
    const a = await makeUser('a')
    const b = await makeUser('b')
    const organizationId = await createAuthOrganization(auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    await setAuthOrganizationMemberLimit(auth, { organizationId, limit: 2 })
    const results = await Promise.allSettled([
      addAuthOrganizationMember(auth, {
        organizationId,
        userId: a.id,
        role: 'member',
      }),
      addAuthOrganizationMember(auth, {
        organizationId,
        userId: b.id,
        role: 'member',
      }),
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(db.member.length, 2)
    void ctx
  })

  test('two invitations to one address leave exactly one', async () => {
    const { auth, db, makeUser } = await realAuth({ teams: false })
    const pia = await makeUser('pia')
    const organizationId = await createAuthOrganization(auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    const results = await Promise.allSettled([
      inviteToAuthOrganization(auth, {
        organizationId,
        email: 'n@x.example',
        role: 'member',
      }),
      inviteToAuthOrganization(auth, {
        organizationId,
        email: 'n@x.example',
        role: 'member',
      }),
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(db.invitation.length, 1)
  })

  test('the hooks that need no session run, and a refusing hook stops the change', async () => {
    const calls: string[] = []
    const real = await realAuth({
      teams: true,
      org: {
        teams: { enabled: true, allowRemovingAllTeams: true },
        organizationHooks: {
          beforeAddMember: async ({ user }: any) => {
            calls.push(`beforeAdd:${user.name}`)
            if (user.name === 'blocked') throw new Error('not this one')
          },
          afterAddMember: async () => void calls.push('afterAdd'),
          beforeRemoveMember: async () => void calls.push('beforeRemove'),
          afterRemoveMember: async () => void calls.push('afterRemove'),
          beforeDeleteTeam: async () => void calls.push('beforeDeleteTeam'),
          afterDeleteTeam: async () => void calls.push('afterDeleteTeam'),
        },
      },
    })
    const pia = await real.makeUser('pia')
    const dario = await real.makeUser('dario')
    const blocked = await real.makeUser('blocked')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    calls.length = 0 // the plugin's own hooks ran for the owner
    await addAuthOrganizationMember(real.auth, {
      organizationId,
      userId: dario.id,
      role: 'member',
    })
    await assert.rejects(
      addAuthOrganizationMember(real.auth, {
        organizationId,
        userId: blocked.id,
        role: 'member',
      }),
      /not this one/
    )
    assert.ok(!real.db.member.some((m) => m.userId === blocked.id))
    await removeAuthOrganizationMember(real.auth, {
      organizationId,
      userId: dario.id,
    })
    await deleteAuthTeam(real.auth, real.db.team[0].id)
    assert.deepEqual(
      calls.filter((c) => !c.startsWith('beforeAdd:blocked')),
      [
        'beforeAdd:dario',
        'afterAdd',
        'beforeRemove',
        'afterRemove',
        'beforeDeleteTeam',
        'afterDeleteTeam',
      ]
    )
  })

  test('a member limit that needs a user gets the added person; an invite or team size that needs a signed-in one fails closed; a listing still answers', async () => {
    const limitFn: any = async (user: any) => user.id.length
    limitFn.defaultLimit = 7
    const real = await realAuth({
      teams: true,
      org: {
        membershipLimit: limitFn,
        teams: {
          enabled: true,
          allowRemovingAllTeams: true,
          maximumMembersPerTeam: async ({ session }: any) =>
            session.user.id.length,
        },
      },
    })
    const pia = await real.makeUser('pia')
    const dario = await real.makeUser('dario')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    // A direct add has the person being added, which better-auth's own add
    // endpoint hands the callback too.
    await addAuthOrganizationMember(real.auth, {
      organizationId,
      userId: dario.id,
      role: 'member',
    })
    assert.ok(real.db.member.some((m) => m.userId === dario.id))
    await assert.rejects(
      inviteToAuthOrganization(real.auth, {
        organizationId,
        email: 'z@x.example',
        role: 'member',
      }),
      (e) => name(e) === 'NotImplementedError'
    )
    const { effectiveMemberLimit } =
      await import('../src/admin-organizations.js')
    assert.equal(await effectiveMemberLimit(real.ctx, { metadata: null }), 7)
    const teamId = await createAuthTeam(real.auth, {
      organizationId,
      name: 'Ops',
    })
    await assert.rejects(
      addAuthTeamMember(real.auth, { teamId, userId: pia.id }),
      (e) => name(e) === 'NotImplementedError'
    )
  })

  test('a failure on the last write of a cascade changes nothing', async () => {
    const real = await realAuth({ teams: true })
    const pia = await real.makeUser('pia')
    const dario = await real.makeUser('dario')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    await addAuthOrganizationMember(real.auth, {
      organizationId,
      userId: dario.id,
      role: 'member',
    })
    const before = {
      member: real.db.member.length,
      team: real.db.team.length,
      teamMember: real.db.teamMember.length,
      organization: real.db.organization.length,
    }
    const original = real.ctx.adapter.transaction
    real.ctx.adapter.transaction = (cb: any) =>
      original.call(real.ctx.adapter, (trx: any) =>
        cb({
          ...trx,
          delete: async (args: any) => {
            if (args.model === 'organization') throw new Error('disk full')
            return trx.delete(args)
          },
        })
      )
    await assert.rejects(
      deleteAuthOrganization(real.auth, organizationId),
      /disk full/
    )
    real.ctx.adapter.transaction = original
    assert.deepEqual(
      {
        member: real.db.member.length,
        team: real.db.team.length,
        teamMember: real.db.teamMember.length,
        organization: real.db.organization.length,
      },
      before
    )
  })

  test('without real transactions a failed cascade leaves the organization, and running it again finishes', async () => {
    const real = await realAuth({ teams: true })
    const pia = await real.makeUser('pia')
    const dario = await real.makeUser('dario')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    await addAuthOrganizationMember(real.auth, {
      organizationId,
      userId: dario.id,
      role: 'member',
    })
    const adapter: any = real.ctx.adapter
    assert.equal(hasRealTransactions(real.ctx), true)
    adapter.options.adapterConfig.transaction = false
    assert.equal(hasRealTransactions(real.ctx), false)
    const original = adapter.delete
    adapter.delete = async (args: any) => {
      if (args.model === 'organization') throw new Error('disk full')
      return original(args)
    }
    await assert.rejects(
      deleteAuthOrganization(real.auth, organizationId),
      /disk full/
    )
    assert.equal(real.db.organization.length, 1)
    adapter.delete = original
    await deleteAuthOrganization(real.auth, organizationId)
    assert.equal(real.db.organization.length, 0)
    assert.equal(real.db.member.length, 0)
    assert.equal(real.db.team.length, 0)
  })

  test('with secondary storage, sessions kept there lose the deleted organization and team too', async () => {
    const store = new Map<string, string>()
    const secondaryStorage = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => void store.set(key, value),
      delete: async (key: string) => void store.delete(key),
    }
    const real = await realAuth({
      teams: true,
      org: { teams: { enabled: true, allowRemovingAllTeams: true } },
      extra: { secondaryStorage },
    })
    const pia = await real.makeUser('pia')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    const teamId = await createAuthTeam(real.auth, {
      organizationId,
      name: 'Ops',
    })
    const session = await real.ctx.internalAdapter.createSession(pia.id)
    await real.ctx.internalAdapter.updateSession(session.token, {
      activeOrganizationId: organizationId,
      activeTeamId: teamId,
    })
    const stored = () => JSON.parse(store.get(session.token)!).session
    assert.equal(stored().activeTeamId, teamId)
    await deleteAuthTeam(real.auth, teamId)
    assert.equal(stored().activeTeamId ?? null, null)
    assert.equal(stored().activeOrganizationId, organizationId)
    await deleteAuthOrganization(real.auth, organizationId)
    assert.equal(stored().activeOrganizationId ?? null, null)
  })

  const withStorage = async (extra: Record<string, any> = {}) => {
    const store = new Map<string, string>()
    const secondaryStorage = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => void store.set(key, value),
      delete: async (key: string) => void store.delete(key),
    }
    const real = await realAuth({
      teams: true,
      org: { teams: { enabled: true, allowRemovingAllTeams: true } },
      extra: { secondaryStorage, ...extra },
    })
    const pia = await real.makeUser('pia')
    const dario = await real.makeUser('dario')
    const organizationId = await createAuthOrganization(real.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    await addAuthOrganizationMember(real.auth, {
      organizationId,
      userId: dario.id,
      role: 'member',
    })
    const sessionOf = async (userId: string) => {
      const session = await real.ctx.internalAdapter.createSession(userId)
      await real.ctx.internalAdapter.updateSession(session.token, {
        activeOrganizationId: organizationId,
      })
      return () => JSON.parse(store.get(session.token)!).session
    }
    return { real, pia, dario, organizationId, sessionOf }
  }

  test('removing someone clears their stored session pointing at the organization', async () => {
    const { real, dario, pia, organizationId, sessionOf } = await withStorage()
    const darios = await sessionOf(dario.id)
    const pias = await sessionOf(pia.id)
    await removeAuthOrganizationMember(real.auth, {
      organizationId,
      userId: dario.id,
    })
    assert.equal(darios().activeOrganizationId ?? null, null)
    assert.equal(pias().activeOrganizationId, organizationId)
  })

  test('a session hook that refuses the clear stops the deletion before anything is deleted', async () => {
    let refuse = false
    const { real, pia, organizationId, sessionOf } = await withStorage({
      databaseHooks: {
        session: {
          update: { before: async () => (refuse ? false : undefined) },
        },
      },
    })
    await sessionOf(pia.id)
    refuse = true
    await assert.rejects(
      deleteAuthOrganization(real.auth, organizationId),
      (e) => name(e) === 'ConflictError'
    )
    assert.equal(real.db.organization.length, 1)
    refuse = false
    await deleteAuthOrganization(real.auth, organizationId)
    assert.equal(real.db.organization.length, 0)
  })

  test('a failed non-transactional delete, run again, leaves no stored session pointing at it', async () => {
    const { real, pia, organizationId, sessionOf } = await withStorage()
    const pias = await sessionOf(pia.id)
    const adapter: any = real.ctx.adapter
    adapter.options.adapterConfig.transaction = false
    const original = adapter.delete
    adapter.delete = async (args: any) => {
      if (args.model === 'organization') throw new Error('disk full')
      return original(args)
    }
    await assert.rejects(
      deleteAuthOrganization(real.auth, organizationId),
      /disk full/
    )
    adapter.delete = original
    await deleteAuthOrganization(real.auth, organizationId)
    assert.equal(real.db.organization.length, 0)
    assert.equal(pias().activeOrganizationId ?? null, null)
  })

  test('a session that switched to another team being deleted is still cleared', async () => {
    const { real, pia, organizationId, sessionOf } = await withStorage()
    const a = await createAuthTeam(real.auth, { organizationId, name: 'A' })
    const b = await createAuthTeam(real.auth, { organizationId, name: 'B' })
    const pias = await sessionOf(pia.id)
    const ia = real.ctx.internalAdapter
    const session = (await ia.listSessions(pia.id))[0]
    await ia.updateSession(session.token, { activeTeamId: a })
    const listSessions = ia.listSessions
    ia.listSessions = async (userId: string) => {
      const found = await listSessions(userId)
      // The switch lands after discovery, before the clear.
      await real.ctx.internalAdapter.updateSession(session.token, {
        activeTeamId: b,
      })
      return found
    }
    await deleteAuthOrganization(real.auth, organizationId)
    ia.listSessions = listSessions
    assert.equal(pias().activeTeamId ?? null, null)
    assert.equal(pias().activeOrganizationId ?? null, null)
  })

  test('someone who joins while sessions are being cleared makes the deletion stop, and a rerun finishes', async () => {
    const { real, organizationId } = await withStorage()
    const late = await real.makeUser('late')
    const ia = real.ctx.internalAdapter
    const listSessions = ia.listSessions
    let joined = false
    ia.listSessions = async (userId: string) => {
      if (!joined) {
        joined = true
        real.db.member.push({
          id: 'late-member',
          organizationId,
          userId: late.id,
          role: 'member',
          createdAt: new Date(),
        })
      }
      return listSessions(userId)
    }
    await assert.rejects(
      deleteAuthOrganization(real.auth, organizationId),
      (e) => name(e) === 'ConflictError'
    )
    assert.equal(real.db.organization.length, 1)
    await deleteAuthOrganization(real.auth, organizationId)
    ia.listSessions = listSessions
    assert.equal(real.db.organization.length, 0)
  })
})
