import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  addAuthOrganizationMember,
  addAuthTeamMember,
  deleteAuthOrganization,
  deleteAuthTeam,
  cancelAuthInvitation,
  createAuthTeam,
  inviteToAuthOrganization,
  removeAuthOrganizationMember,
  resendAuthInvitation,
  setAuthOrganizationMemberLimit,
  setAuthOrganizationMemberRole,
} from '../src/admin-organizations.js'
import { organizationMemberLimit } from '../src/organization-member-limit.js'
import { fakeAuth } from './helpers/fake-auth.js'

const names = (error: any) => error?.constructor?.name

const setup = (options: Record<string, any> = {}) => {
  const sent: any[] = []
  const fake = fakeAuth(
    {
      user: [
        { id: 'pia', email: 'pia@x.example' },
        { id: 'dario', email: 'dario@x.example' },
        { id: 'out', email: 'out@x.example' },
      ],
      organization: [{ id: 'org', name: 'Org', slug: 'org', metadata: null }],
      member: [
        {
          id: 'm1',
          organizationId: 'org',
          userId: 'pia',
          role: 'owner',
          createdAt: new Date(1),
        },
        {
          id: 'm2',
          organizationId: 'org',
          userId: 'dario',
          role: 'member',
          createdAt: new Date(2),
        },
      ],
      team: [],
      teamMember: [],
      invitation: [],
    },
    {
      plugins: ['organization'],
      pluginOptions: {
        organization: {
          teams: { enabled: true, ...(options.teams ?? {}) },
          sendInvitationEmail: async (data: any) => {
            sent.push(data)
          },
          ...(options.org ?? {}),
        },
      },
    }
  )
  return { ...fake, sent }
}

describe('organizations', () => {
  test('without the plugin everything is a 501', async () => {
    const { auth } = fakeAuth({ user: [] })
    await assert.rejects(
      setAuthOrganizationMemberLimit(auth, { organizationId: 'x', limit: 1 }),
      (e) => names(e) === 'NotImplementedError'
    )
  })

  test('the last owner can be neither demoted nor removed; others can', async () => {
    const { auth, tables } = setup()
    await assert.rejects(
      setAuthOrganizationMemberRole(auth, {
        organizationId: 'org',
        userId: 'pia',
        role: 'member',
      }),
      (e) => names(e) === 'ConflictError'
    )
    await assert.rejects(
      removeAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'pia',
      }),
      (e) => names(e) === 'ConflictError'
    )
    await setAuthOrganizationMemberRole(auth, {
      organizationId: 'org',
      userId: 'dario',
      role: 'admin',
    })
    assert.equal(tables.member.find((m) => m.userId === 'dario')!.role, 'admin')
    await removeAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'dario',
    })
    assert.equal(tables.member.length, 1)
  })

  test('a role the organization does not have is refused; a custom role from the plugin is allowed', async () => {
    const { auth } = setup({ org: { roles: { auditor: {} } } })
    await assert.rejects(
      setAuthOrganizationMemberRole(auth, {
        organizationId: 'org',
        userId: 'dario',
        role: 'wizard',
      }),
      (e) => names(e) === 'BadRequestError'
    )
    await setAuthOrganizationMemberRole(auth, {
      organizationId: 'org',
      userId: 'dario',
      role: 'auditor',
    })
  })

  test('the creator role decides who the last owner is', async () => {
    const { auth, tables } = setup({ org: { creatorRole: 'admin' } })
    tables.member[0].role = 'admin'
    await assert.rejects(
      removeAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'pia',
      }),
      (e) => names(e) === 'ConflictError'
    )
  })

  test('inviting: email is sent, duplicates and members are refused, the limit is honoured', async () => {
    const { auth, sent, tables } = setup()
    const { invitationId, emailSent } = await inviteToAuthOrganization(auth, {
      organizationId: 'org',
      email: 'New@X.example',
      role: 'member',
    })
    assert.equal(emailSent, true)
    assert.equal(sent[0].email, 'new@x.example')
    assert.equal(sent[0].inviter.user.id, 'pia')
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'new@x.example',
        role: 'member',
      }),
      (e) => names(e) === 'ConflictError'
    )
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'dario@x.example',
        role: 'member',
      }),
      (e) => names(e) === 'ConflictError'
    )
    await setAuthOrganizationMemberLimit(auth, {
      organizationId: 'org',
      limit: 2,
    })
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'late@x.example',
        role: 'member',
      }),
      /is full/
    )
    assert.equal(
      (await resendAuthInvitation(auth, invitationId)).emailSent,
      true
    )
    await cancelAuthInvitation(auth, invitationId)
    assert.equal(tables.invitation[0].status, 'canceled')
    await assert.rejects(
      cancelAuthInvitation(auth, invitationId),
      (e) => names(e) === 'BadRequestError'
    )
  })

  test("with no limit configured anywhere, better-auth's 100 applies", async () => {
    const { auth, tables } = setup()
    for (let i = 0; i < 98; i++) {
      tables.member.push({
        id: `x${i}`,
        organizationId: 'org',
        userId: `u${i}`,
        role: 'member',
        createdAt: new Date(3),
      })
    }
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'q@x.example',
        role: 'member',
      }),
      /100 of 100|of 100 members/
    )
  })

  test('an invitation into a team needs teams to be on', async () => {
    const { auth } = setup({ org: { teams: undefined } })
    // teams.enabled stays true from setup; switch it off.
    auth as any
    const off = fakeAuth(
      {
        user: [{ id: 'pia', email: 'p@x' }],
        organization: [{ id: 'org', name: 'O', slug: 'o' }],
        member: [
          { id: 'm', organizationId: 'org', userId: 'pia', role: 'owner' },
        ],
      },
      { plugins: ['organization'], pluginOptions: { organization: {} } }
    )
    await assert.rejects(
      inviteToAuthOrganization(off.auth, {
        organizationId: 'org',
        email: 'a@x.example',
        role: 'member',
        teamId: 't',
      }),
      (e) => names(e) === 'NotImplementedError'
    )
  })

  test('teams: only organization members join, once, up to the maximum', async () => {
    const { auth, tables } = setup({ teams: { maximumMembersPerTeam: 1 } })
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    await assert.rejects(
      addAuthTeamMember(auth, { teamId, userId: 'out' }),
      (e) => names(e) === 'NotFoundError' || names(e) === 'BadRequestError'
    )
    await addAuthTeamMember(auth, { teamId, userId: 'pia' })
    await addAuthTeamMember(auth, { teamId, userId: 'pia' })
    assert.equal(tables.teamMember.length, 1)
    assert.equal(tables.team[0].memberCount, 1)
    await assert.rejects(
      addAuthTeamMember(auth, { teamId, userId: 'dario' }),
      (e) => names(e) === 'ConflictError'
    )
  })

  test("removing a member takes them out of the organization's teams", async () => {
    const { auth, tables } = setup()
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    await addAuthTeamMember(auth, { teamId, userId: 'dario' })
    await removeAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'dario',
    })
    assert.equal(tables.teamMember.length, 0)
    assert.equal(tables.team[0].memberCount, 0)
  })

  test('the member limit lives in metadata and organizationMemberLimit reads it', async () => {
    const { auth, tables } = setup()
    await setAuthOrganizationMemberLimit(auth, {
      organizationId: 'org',
      limit: 7,
    })
    assert.deepEqual(JSON.parse(tables.organization[0].metadata), {
      memberLimit: 7,
    })
    const limit = organizationMemberLimit({ default: 10 })
    assert.equal(await limit(undefined, tables.organization[0]), 7)
    assert.equal(await limit(undefined, { metadata: '{"other":1}' }), 10)
    assert.equal(limit.defaultLimit, 10)
    await setAuthOrganizationMemberLimit(auth, {
      organizationId: 'org',
      limit: null,
    })
    assert.equal(tables.organization[0].metadata, null)
    await assert.rejects(
      setAuthOrganizationMemberLimit(auth, { organizationId: 'org', limit: 0 }),
      (e) => names(e) === 'BadRequestError'
    )
  })

  test('a membershipLimit callback that needs a signed-in user falls back instead of failing', async () => {
    const fn: any = async (user: any) => user.id.length
    fn.defaultLimit = 12
    const { context } = setup({ org: { membershipLimit: fn } })
    const { effectiveMemberLimit } =
      await import('../src/admin-organizations.js')
    assert.equal(await effectiveMemberLimit(context, { metadata: null }), 12)
  })

  test('roles with spaces around the commas are understood', async () => {
    const { auth, tables } = setup()
    tables.member[0].role = 'admin, owner'
    await assert.rejects(
      removeAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'pia',
      }),
      (e) => names(e) === 'ConflictError'
    )
  })

  test('an invitation into a full team is refused', async () => {
    const { auth, tables } = setup({ teams: { maximumMembersPerTeam: 1 } })
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    await addAuthTeamMember(auth, { teamId, userId: 'pia' })
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'z@x.example',
        role: 'member',
        teamId,
      }),
      (e) => names(e) === 'ConflictError'
    )
    assert.equal(tables.invitation.length, 0)
  })
})

describe('deleting and adding directly', () => {
  test('deleting an organization takes its members, teams, team memberships and invitations', async () => {
    const { auth, tables } = setup()
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    await addAuthTeamMember(auth, { teamId, userId: 'pia' })
    await inviteToAuthOrganization(auth, {
      organizationId: 'org',
      email: 'n@x.example',
      role: 'member',
    })
    await deleteAuthOrganization(auth, 'org')
    for (const model of [
      'organization',
      'member',
      'team',
      'teamMember',
      'invitation',
    ]) {
      assert.equal(tables[model].length, 0, model)
    }
    assert.equal(tables.user.length, 3)
    await assert.rejects(
      deleteAuthOrganization(auth, 'org'),
      (e) => names(e) === 'NotFoundError'
    )
  })

  test('adding a member checks the role, existing members and the limit', async () => {
    const { auth, tables } = setup()
    await addAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'out',
      role: 'admin',
    })
    assert.equal(tables.member.at(-1)!.role, 'admin')
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      (e) => names(e) === 'ConflictError'
    )
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'ghost',
        role: 'member',
      }),
      (e) => names(e) === 'NotFoundError'
    )
    await tables.member.splice(2)
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'wizard',
      }),
      (e) => names(e) === 'BadRequestError'
    )
    await setAuthOrganizationMemberLimit(auth, {
      organizationId: 'org',
      limit: 2,
    })
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      /is full/
    )
  })

  test('deleting a team keeps its people in the organization', async () => {
    const { auth, tables } = setup({ teams: { allowRemovingAllTeams: true } })
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    await addAuthTeamMember(auth, { teamId, userId: 'pia' })
    await deleteAuthTeam(auth, teamId)
    assert.equal(tables.team.length, 0)
    assert.equal(tables.teamMember.length, 0)
    assert.equal(tables.member.length, 2)
    await assert.rejects(
      deleteAuthTeam(auth, teamId),
      (e) => names(e) === 'NotFoundError'
    )
  })
})

describe('decisions read every row, not a capped page', () => {
  const crowd = (tables: any, n: number, last: Record<string, any> = {}) => {
    for (let i = 0; i < n; i++) {
      tables.member.push({
        id: `x${String(i).padStart(6, '0')}`,
        organizationId: 'org',
        userId: `u${i}`,
        role: 'member',
        createdAt: new Date(3),
        ...(i === n - 1 ? last : {}),
      })
    }
  }

  test('a second owner past the first 10,000 members lets the first be demoted', async () => {
    const { auth, tables } = setup()
    crowd(tables, 10001, { role: 'owner' })
    await setAuthOrganizationMemberRole(auth, {
      organizationId: 'org',
      userId: 'pia',
      role: 'member',
    })
    assert.equal(tables.member[0].role, 'member')
  })

  test('an invitation counts every member against the limit', async () => {
    const { auth, tables } = setup()
    crowd(tables, 10001)
    await setAuthOrganizationMemberLimit(auth, {
      organizationId: 'org',
      limit: 10003,
    })
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'new@x.example',
        role: 'member',
      }),
      /10003 of 10003/
    )
  })

  test('an invitation to a member past the first 10,000 is refused', async () => {
    const { auth, tables } = setup()
    tables.user.push({ id: 'late', email: 'late@x.example' })
    crowd(tables, 10001, { userId: 'late' })
    await setAuthOrganizationMemberLimit(auth, {
      organizationId: 'org',
      limit: 20000,
    })
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'late@x.example',
        role: 'member',
      }),
      /already a member/
    )
  })

  test('deleting a team clears it from an invitation past the first 100,000', async () => {
    const { auth, tables } = setup({ teams: { allowRemovingAllTeams: true } })
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    for (let i = 0; i < 100001; i++) {
      tables.invitation.push({
        id: `i${String(i).padStart(6, '0')}`,
        organizationId: 'org',
        email: `${i}@x.example`,
        status: 'pending',
        teamId: i === 100000 ? `other,${teamId}` : null,
      })
    }
    await deleteAuthTeam(auth, teamId)
    assert.equal(tables.invitation.at(-1)!.teamId, 'other')
  })
})

describe('direct adds and hooks', () => {
  test('a beforeAddMember hook can add fields but not change who or where', async () => {
    const { auth, tables } = setup({
      org: {
        organizationHooks: {
          beforeAddMember: async () => ({
            data: { userId: 'dario', organizationId: 'elsewhere', note: 'x' },
          }),
        },
      },
    })
    await addAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'out',
      role: 'member',
    })
    const row = tables.member.at(-1)!
    assert.deepEqual(
      [row.userId, row.organizationId, row.note],
      ['out', 'org', 'x']
    )
    assert.equal(tables.member.filter((m) => m.userId === 'dario').length, 1)
  })

  test('a failing after-hook is logged and the saved change stands', async () => {
    const logged: unknown[] = []
    const { auth, tables, context } = setup({
      teams: { allowRemovingAllTeams: true },
      org: {
        organizationHooks: {
          afterAddMember: async () => {
            throw new Error('webhook down')
          },
          afterRemoveMember: async () => {
            throw new Error('webhook down')
          },
          afterDeleteTeam: async () => {
            throw new Error('webhook down')
          },
        },
      },
    })
    ;(context as any).logger = { error: (...a: unknown[]) => logged.push(a) }
    await addAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'out',
      role: 'member',
    })
    assert.ok(tables.member.some((m) => m.userId === 'out'))
    await removeAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'out',
    })
    assert.ok(!tables.member.some((m) => m.userId === 'out'))
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    await deleteAuthTeam(auth, teamId)
    assert.equal(tables.team.length, 0)
    assert.equal(logged.length, 3)
  })

  test('a before-hook refusal is still the error', async () => {
    const { auth, tables } = setup({
      org: {
        organizationHooks: {
          beforeAddMember: async () => {
            throw new Error('not this one')
          },
        },
      },
    })
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      /not this one/
    )
    assert.ok(!tables.member.some((m) => m.userId === 'out'))
  })

  test('a mailer or hook that calls back into the same organization does not wait on itself', async () => {
    let fake: any
    fake = setup({
      org: {
        sendInvitationEmail: async () => {
          await addAuthOrganizationMember(fake.auth, {
            organizationId: 'org',
            userId: 'out',
            role: 'member',
          })
        },
        organizationHooks: {
          beforeAddMember: async ({ user }: any) => {
            if (user.id === 'out') {
              await setAuthOrganizationMemberRole(fake.auth, {
                organizationId: 'org',
                userId: 'dario',
                role: 'admin',
              })
            }
          },
        },
      },
    })
    const settled = await Promise.race([
      inviteToAuthOrganization(fake.auth, {
        organizationId: 'org',
        email: 'n@x.example',
        role: 'member',
      }).then(() => 'done'),
      new Promise((r) => setTimeout(() => r('stuck'), 2000)),
    ])
    assert.equal(settled, 'done')
    assert.ok(fake.tables.member.some((m: any) => m.userId === 'out'))
    assert.equal(
      fake.tables.member.find((m: any) => m.userId === 'dario').role,
      'admin'
    )
  })

  test('a failed check after the write takes the row out again, so a retry works', async () => {
    const { auth, tables, context } = setup()
    const findMany = context.adapter.findMany
    let failNext = 0
    context.adapter.findMany = async (args: any) => {
      if (failNext && args.offset === 0 && args.where.length >= 1) {
        failNext--
        throw new Error('connection reset')
      }
      return findMany(args)
    }
    const arm = () => {
      const create = context.adapter.create
      context.adapter.create = async (args: any) => {
        context.adapter.create = create
        const row = await create(args)
        failNext = 1
        return row
      }
    }
    arm()
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      /connection reset/
    )
    assert.ok(!tables.member.some((m) => m.userId === 'out'))
    await addAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'out',
      role: 'member',
    })
    arm()
    await assert.rejects(
      inviteToAuthOrganization(auth, {
        organizationId: 'org',
        email: 'n@x.example',
        role: 'member',
      }),
      /connection reset/
    )
    assert.equal(tables.invitation.length, 0)
    await inviteToAuthOrganization(auth, {
      organizationId: 'org',
      email: 'n@x.example',
      role: 'member',
    })
    assert.equal(tables.invitation.length, 1)
  })
})

describe('second review: callbacks, rechecks and undo', () => {
  const within = <T>(p: Promise<T>) =>
    Promise.race([
      p.then(() => 'done'),
      new Promise((r) => setTimeout(() => r('stuck'), 2000)),
    ])

  test('a membershipLimit or team size callback that calls back into the organization does not wait on itself', async () => {
    let fake: any
    const limit: any = async () => {
      await setAuthOrganizationMemberRole(fake.auth, {
        organizationId: 'org',
        userId: 'dario',
        role: 'admin',
      })
      return 50
    }
    fake = setup({
      teams: {
        maximumMembersPerTeam: async () => {
          await setAuthOrganizationMemberRole(fake.auth, {
            organizationId: 'org',
            userId: 'dario',
            role: 'member',
          })
          return 5
        },
      },
      org: { membershipLimit: limit },
    })
    assert.equal(
      await within(
        inviteToAuthOrganization(fake.auth, {
          organizationId: 'org',
          email: 'n@x.example',
          role: 'member',
        })
      ),
      'done'
    )
    const teamId = await createAuthTeam(fake.auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    assert.equal(
      await within(
        inviteToAuthOrganization(fake.auth, {
          organizationId: 'org',
          email: 't@x.example',
          role: 'member',
          teamId,
        })
      ),
      'done'
    )
  })

  test('a removal whose membership was replaced while its hook ran is refused', async () => {
    const { auth, tables } = setup({
      org: {
        organizationHooks: {
          beforeRemoveMember: async () => {
            const i = tables.member.findIndex((m: any) => m.userId === 'dario')
            tables.member.splice(i, 1, {
              id: 'm-new',
              organizationId: 'org',
              userId: 'dario',
              role: 'member',
              createdAt: new Date(5),
            })
          },
        },
      },
    })
    await assert.rejects(
      removeAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'dario',
      }),
      (e) => names(e) === 'ConflictError'
    )
    assert.ok(tables.member.some((m) => m.id === 'm-new'))
  })

  test('the inviter is the oldest owner, whatever order the rows are paged in', async () => {
    const { auth, tables, sent } = setup()
    tables.member[0].createdAt = new Date(10)
    tables.member.push({
      id: 'zz-owner',
      organizationId: 'org',
      userId: 'out',
      role: 'owner',
      createdAt: new Date(1),
    })
    for (let i = 0; i < 1001; i++) {
      tables.member.push({
        id: `a${String(i).padStart(4, '0')}`,
        organizationId: 'org',
        userId: `u${i}`,
        role: 'member',
        createdAt: new Date(1),
      })
    }
    await setAuthOrganizationMemberLimit(auth, {
      organizationId: 'org',
      limit: 5000,
    })
    await inviteToAuthOrganization(auth, {
      organizationId: 'org',
      email: 'n@x.example',
      role: 'member',
    })
    assert.equal(tables.invitation[0].inviterId, 'out')
    assert.equal(sent[0].inviter.user.id, 'out')
  })

  test('when undoing a failed check fails too, that is logged and the check error still goes out', async () => {
    const logged: unknown[][] = []
    const { auth, context } = setup()
    ;(context as any).logger = { error: (...a: unknown[]) => logged.push(a) }
    const { findMany, create, delete: del } = context.adapter
    let armed = false
    context.adapter.create = async (args: any) => {
      armed = true
      return create(args)
    }
    context.adapter.findMany = async (args: any) => {
      if (armed && args.offset === 0) throw new Error('connection reset')
      return findMany(args)
    }
    context.adapter.delete = async (args: any) => {
      if (armed) throw new Error('still down')
      return del(args)
    }
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      /connection reset/
    )
    assert.equal(logged.length, 1)
    assert.match(String(logged[0][0]), /member .* stays until removed/)
  })

  test('an add uses the limit and the organization as they are when its turn comes', async () => {
    const lowered = setup({
      org: {
        organizationHooks: {
          beforeAddMember: async () => {
            await setAuthOrganizationMemberLimit(lowered.auth, {
              organizationId: 'org',
              limit: 2,
            })
          },
        },
      },
    })
    await assert.rejects(
      addAuthOrganizationMember(lowered.auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      /is full/
    )
    const gone = setup({
      org: {
        organizationHooks: {
          beforeAddMember: async () => {
            await deleteAuthOrganization(gone.auth, 'org')
          },
        },
      },
    })
    await assert.rejects(
      addAuthOrganizationMember(gone.auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      (e) => names(e) === 'NotFoundError'
    )
    assert.equal(gone.tables.member.length, 0)
  })

  test('without real transactions, removing a member brings every team count up to date', async () => {
    const { auth, tables } = setup()
    const teamId = await createAuthTeam(auth, {
      organizationId: 'org',
      name: 'Ops',
    })
    await addAuthTeamMember(auth, { teamId, userId: 'pia' })
    tables.team[0].memberCount = 7 // left stale by an earlier failed attempt
    await removeAuthOrganizationMember(auth, {
      organizationId: 'org',
      userId: 'dario',
    })
    assert.equal(tables.team[0].memberCount, 1)
  })

  test('a membershipLimit answer is not used for an organization that changed meanwhile', async () => {
    const limit: any = async (_user: any, org: any) =>
      org.name === 'Org' ? 50 : 2
    const { auth, tables } = setup({
      org: {
        membershipLimit: limit,
        organizationHooks: {
          beforeAddMember: async () => {
            tables.organization[0].name = 'Small org'
          },
        },
      },
    })
    await assert.rejects(
      addAuthOrganizationMember(auth, {
        organizationId: 'org',
        userId: 'out',
        role: 'member',
      }),
      /changed while this was waiting/
    )
    assert.ok(!tables.member.some((m) => m.userId === 'out'))
  })
})
