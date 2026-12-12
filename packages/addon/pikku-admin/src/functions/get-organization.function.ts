import { NotFoundError, NotImplementedError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import { defaultMemberLimit } from '@pikku/better-auth'
import {
  GetOrganizationInput,
  GetOrganizationOutput,
} from '../lib/org.schemas.js'
import {
  firstOwners,
  ownerRoleOf,
  lastSignedIn,
  limitsFor,
  orgContext,
  organizationCore,
  usersById,
} from '../lib/orgs.js'
import { safeFindMany, toIso } from '../lib/people.js'

export const getOrganization = pikkuFunc({
  title: 'Get Organization',
  description:
    'One organization: its members with their role and last sign-in, teams with member counts, invitations, and member limit.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:read'],
  input: GetOrganizationInput,
  output: GetOrganizationOutput,
  func: async ({ auth }, { organizationId }) => {
    const ctx = await orgContext(auth)
    if (!ctx) {
      throw new NotImplementedError('The organization plugin is not installed')
    }
    const org = await ctx.adapter.findOne({
      model: 'organization',
      where: [{ field: 'id', value: organizationId }],
    })
    if (!org) {
      throw new NotFoundError('Organization not found')
    }
    const [members, teams, invitations] = await Promise.all([
      safeFindMany(ctx, {
        model: 'member',
        where: [{ field: 'organizationId', value: organizationId }],
        sortBy: { field: 'createdAt', direction: 'asc' },
        limit: 10000,
      }),
      safeFindMany(ctx, {
        model: 'team',
        where: [{ field: 'organizationId', value: organizationId }],
        limit: 1000,
      }),
      safeFindMany(ctx, {
        model: 'invitation',
        where: [{ field: 'organizationId', value: organizationId }],
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit: 500,
      }),
    ])
    const teamIds = teams.map((t) => t.id)
    const teamMembers = teamIds.length
      ? await safeFindMany(ctx, {
          model: 'teamMember',
          where: [{ field: 'teamId', operator: 'in', value: teamIds }],
          select: ['teamId'],
          limit: 100000,
        })
      : []
    const users = await usersById(ctx, [
      ...members.map((m) => m.userId),
      ...invitations.map((i) => i.inviterId),
    ])
    const seen = await lastSignedIn(
      ctx,
      members.map((m) => m.userId)
    )
    const owner = firstOwners(members, ownerRoleOf(ctx)).get(org.id)
    return {
      organization: organizationCore(org, owner, users),
      members: members.map((m) => {
        const user = users.get(m.userId)
        return {
          memberId: m.id,
          userId: m.userId,
          name: user?.name ?? undefined,
          email: user?.email ?? '',
          role: m.role,
          createdAt: toIso(m.createdAt) ?? new Date(0).toISOString(),
          lastSignedInAt: seen.get(m.userId),
        }
      }),
      teams: teams.map((t) => ({
        id: t.id,
        name: t.name,
        members: teamMembers.filter((tm) => tm.teamId === t.id).length,
      })),
      invitations: invitations.map((i) => {
        const inviter = users.get(i.inviterId)
        return {
          id: i.id,
          email: i.email,
          role: i.role ?? undefined,
          teamId: i.teamId ?? undefined,
          status: i.status,
          expiresAt: toIso(i.expiresAt) ?? new Date(0).toISOString(),
          createdAt: toIso(i.createdAt) ?? new Date(0).toISOString(),
          inviter: inviter
            ? { id: inviter.id, name: inviter.name ?? undefined }
            : undefined,
        }
      }),
      ...(await limitsFor(ctx, org)),
      defaultMemberLimit: defaultMemberLimit(ctx),
    }
  },
})
