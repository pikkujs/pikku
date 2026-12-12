import { pikkuFunc } from '#pikku/addon/function'
import { defaultMemberLimit } from '@pikku/better-auth'
import {
  ListOrganizationsInput,
  ListOrganizationsOutput,
} from '../lib/org.schemas.js'
import {
  firstOwners,
  limitsFor,
  orgContext,
  organizationCore,
  usersById,
} from '../lib/orgs.js'
import { safeFindMany } from '../lib/people.js'

const EMPTY = {
  organizations: [],
  counts: { organizations: 0, members: 0, nearLimit: 0, invitesWaiting: 0 },
  defaultMemberLimit: null,
  teamsEnabled: false,
}

export const listOrganizations = pikkuFunc({
  title: 'List Organizations',
  description:
    "Lists the organizations with their member counts, member limit (the organization's own, or the app default), teams, waiting invitations and who started them, plus totals. Empty when the organization plugin is not installed.",
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:read'],
  input: ListOrganizationsInput,
  output: ListOrganizationsOutput,
  func: async ({ auth }, { search }) => {
    const ctx = await orgContext(auth)
    if (!ctx) {
      return EMPTY
    }
    const now = Date.now()
    const [orgs, members, invitations, teams] = await Promise.all([
      safeFindMany(ctx, {
        model: 'organization',
        limit: 2000,
        sortBy: { field: 'createdAt', direction: 'desc' },
      }),
      safeFindMany(ctx, { model: 'member', limit: 100000 }),
      safeFindMany(ctx, {
        model: 'invitation',
        where: [{ field: 'status', value: 'pending' }],
        limit: 100000,
      }),
      safeFindMany(ctx, {
        model: 'team',
        select: ['id', 'organizationId'],
        limit: 100000,
      }),
    ])
    const owners = firstOwners(members)
    const users = await usersById(
      ctx,
      [...owners.values()].map((m) => m.userId)
    )
    const waiting = invitations.filter(
      (i) => new Date(i.expiresAt).getTime() > now
    )
    const needle = search?.toLowerCase()
    const rows: any[] = []
    let nearLimit = 0
    for (const org of orgs) {
      const mine = members.filter((m) => m.organizationId === org.id)
      const limits = await limitsFor(ctx, org)
      const near =
        limits.memberLimit !== null && mine.length >= limits.memberLimit * 0.8
      if (near) nearLimit++
      if (needle && !`${org.name} ${org.slug}`.toLowerCase().includes(needle)) {
        continue
      }
      rows.push({
        ...organizationCore(org, owners.get(org.id), users),
        members: mine.length,
        ...limits,
        teams: teams.filter((t) => t.organizationId === org.id).length,
        invitesWaiting: waiting.filter((i) => i.organizationId === org.id)
          .length,
      })
    }
    return {
      organizations: rows,
      counts: {
        organizations: orgs.length,
        members: new Set(members.map((m) => m.userId)).size,
        nearLimit,
        invitesWaiting: waiting.length,
      },
      defaultMemberLimit: defaultMemberLimit(ctx),
      teamsEnabled: Boolean(
        (ctx.options?.plugins ?? []).find((p: any) => p?.id === 'organization')
          ?.options?.teams?.enabled
      ),
    }
  },
})
