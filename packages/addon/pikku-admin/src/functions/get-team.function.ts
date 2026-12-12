import { NotFoundError, NotImplementedError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import { GetTeamInput, GetTeamOutput } from '../lib/org.schemas.js'
import { lastSignedIn, orgContext, usersById } from '../lib/orgs.js'
import { safeFindMany } from '../lib/people.js'

export const getTeam = pikkuFunc({
  title: 'Get Team',
  description:
    'A team and its members, each with their role in the organization and last sign-in.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:read'],
  input: GetTeamInput,
  output: GetTeamOutput,
  func: async ({ auth }, { teamId }) => {
    const ctx = await orgContext(auth)
    if (!ctx) {
      throw new NotImplementedError('The organization plugin is not installed')
    }
    const team = await ctx.adapter.findOne({
      model: 'team',
      where: [{ field: 'id', value: teamId }],
    })
    if (!team) {
      throw new NotFoundError('Team not found')
    }
    const org = await ctx.adapter.findOne({
      model: 'organization',
      where: [{ field: 'id', value: team.organizationId }],
    })
    const teamMembers = await safeFindMany(ctx, {
      model: 'teamMember',
      where: [{ field: 'teamId', value: teamId }],
      limit: 10000,
    })
    const ids = teamMembers.map((tm) => tm.userId)
    const [users, seen, orgMembers] = await Promise.all([
      usersById(ctx, ids),
      lastSignedIn(ctx, ids),
      safeFindMany(ctx, {
        model: 'member',
        where: [{ field: 'organizationId', value: team.organizationId }],
        limit: 10000,
      }),
    ])
    return {
      team: {
        id: team.id,
        name: team.name,
        organizationId: team.organizationId,
        organizationName: org?.name ?? '',
      },
      members: teamMembers.map((tm) => {
        const user = users.get(tm.userId)
        return {
          userId: tm.userId,
          name: user?.name ?? undefined,
          email: user?.email ?? '',
          role: orgMembers.find((m) => m.userId === tm.userId)?.role ?? '',
          lastSignedInAt: seen.get(tm.userId),
        }
      }),
    }
  },
})
