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
