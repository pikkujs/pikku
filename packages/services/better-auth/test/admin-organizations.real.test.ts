import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  addAuthOrganizationMember,
  addAuthTeamMember,
  createAuthOrganization,
  createAuthTeam,
  deleteAuthOrganization,
  deleteAuthTeam,
  inviteToAuthOrganization,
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

  test('the last team stays when the app says so', async () => {
    const real = await realAuth({ teams: false })
    const real2 = await realAuth({ teams: true, org: {} })
    ;(
      real2.ctx.options.plugins.find((p: any) => p.id === 'organization')
        .options.teams as any
    ).allowRemovingAllTeams = false
    const pia = await real2.makeUser('pia')
    const organizationId = await createAuthOrganization(real2.auth, {
      name: 'Org',
      slug: 'org',
      ownerId: pia.id,
    })
    const teams = real2.db.team
    const only = teams.length
      ? teams[0].id
      : await createAuthTeam(real2.auth, { organizationId, name: 'Only' })
    while (real2.db.team.length > 1) real2.db.team.pop()
    await assert.rejects(
      deleteAuthTeam(real2.auth, only),
      (e) => name(e) === 'ConflictError'
    )
    void real
  })
})
