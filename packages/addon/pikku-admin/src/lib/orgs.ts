import {
  effectiveMemberLimit,
  organizationOwnerRole,
  readOrganizationMemberLimit,
} from '@pikku/better-auth'
import { pluginIds, safeFindMany, toIso } from './people.js'

export const orgContext = async (auth: any) => {
  if (!auth) {
    return undefined
  }
  const ctx = await (await auth()).$context
  return pluginIds(ctx).includes('organization') ? ctx : undefined
}

const unique = <T>(values: T[]) => [...new Set(values)]

/** Users by id, as a map. */
export const usersById = async (ctx: any, ids: string[]) => {
  const wanted = unique(ids.filter(Boolean))
  if (wanted.length === 0) {
    return new Map<string, any>()
  }
  const rows = await safeFindMany(ctx, {
    model: 'user',
    where: [{ field: 'id', operator: 'in', value: wanted }],
    limit: wanted.length,
  })
  return new Map(rows.map((row) => [row.id, row]))
}

/** Newest session activity per user, as ISO strings. */
export const lastSignedIn = async (ctx: any, ids: string[]) => {
  const wanted = unique(ids)
  const out = new Map<string, string>()
  if (wanted.length === 0) {
    return out
  }
  const sessions = await safeFindMany(ctx, {
    model: 'session',
    where: [{ field: 'userId', operator: 'in', value: wanted }],
    select: ['userId', 'createdAt', 'updatedAt'],
    limit: 100000,
  })
  const best = new Map<string, number>()
  for (const session of sessions) {
    const at = Math.max(
      new Date(session.updatedAt).getTime() || 0,
      new Date(session.createdAt).getTime() || 0
    )
    if (at > (best.get(session.userId) ?? 0)) {
      best.set(session.userId, at)
    }
  }
  for (const [id, at] of best) {
    out.set(id, new Date(at).toISOString())
  }
  return out
}

/** The first owner of each organization, by member creation order. */
export const firstOwners = (members: any[], ownerRole = 'owner') => {
  const owners = new Map<string, any>()
  const sorted = [...members].sort(
    (a, b) =>
      (new Date(a.createdAt).getTime() || 0) -
      (new Date(b.createdAt).getTime() || 0)
  )
  for (const member of sorted) {
    if (
      String(member.role)
        .split(',')
        .map((r) => r.trim())
        .includes(ownerRole) &&
      !owners.has(member.organizationId)
    ) {
      owners.set(member.organizationId, member)
    }
  }
  return owners
}

export const organizationCore = (
  org: any,
  ownerMember: any,
  users: Map<string, any>
) => {
  const owner = ownerMember ? users.get(ownerMember.userId) : undefined
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    logo: org.logo ?? undefined,
    createdAt: toIso(org.createdAt) ?? new Date(0).toISOString(),
    createdBy: owner
      ? { id: owner.id, name: owner.name ?? undefined }
      : undefined,
  }
}

export const limitsFor = async (ctx: any, org: any) => {
  const effective = await effectiveMemberLimit(ctx, org)
  const own = readOrganizationMemberLimit(org.metadata) !== null
  return { memberLimit: effective, memberLimitIsDefault: !own }
}

/** The role that owns an organization on this instance. */
export const ownerRoleOf = organizationOwnerRole
