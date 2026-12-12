import { callAuthApi } from './auth-errors.js'
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  NotImplementedError,
} from '@pikku/core/errors'
import type { AuthGetter } from './admin-users.js'
import { readOrganizationMemberLimit } from './organization-member-limit.js'

/*
 * Organization administration for the admin addon: members, invitations, teams
 * and member limits. Reads and writes go through better-auth's adapter with
 * the organization plugin's own table shapes; creating an organization goes
 * through the plugin's API, which also seeds its owner.
 */

const context = async (auth: AuthGetter) => {
  if (!auth) {
    throw new NotImplementedError(
      'Organization management requires better-auth to be wired (services.auth is missing)'
    )
  }
  const ctx = await (await auth()).$context
  if (
    !(ctx.options?.plugins ?? []).some((p: any) => p?.id === 'organization')
  ) {
    throw new NotImplementedError(
      'Organization management requires the organization() plugin to be wired into better-auth'
    )
  }
  return ctx
}

/** The role that owns an organization: the plugin's `creatorRole`, `owner` by default. */
export const organizationOwnerRole = (ctx: any): string =>
  orgOptions(ctx).creatorRole ?? 'owner'

/** The roles an organization can hand out: the built-in three plus any the plugin was given. */
const knownRoles = (ctx: any): Set<string> =>
  new Set([
    'owner',
    'admin',
    'member',
    ...Object.keys(orgOptions(ctx).roles ?? {}),
  ])

const assertRoles = (ctx: any, role: string) => {
  const unknown = role
    .split(',')
    .map((r) => r.trim())
    .filter((r) => !knownRoles(ctx).has(r))
  if (!role.trim() || unknown.length) {
    throw new BadRequestError(
      unknown.length
        ? `Unknown role: ${unknown.join(', ')}. This organization has: ${[...knownRoles(ctx)].join(', ')}`
        : 'A role is required'
    )
  }
}

const orgOptions = (ctx: any): any =>
  (ctx.options?.plugins ?? []).find((p: any) => p?.id === 'organization')
    ?.options ?? {}

const one = (ctx: any, model: string, field: string, value: string) =>
  ctx.adapter.findOne({ model, where: [{ field, value }] })

const count = (ctx: any, model: string, where: any[]) =>
  ctx.adapter.count({ model, where })

const requireOrganization = async (ctx: any, organizationId: string) => {
  const org = await one(ctx, 'organization', 'id', organizationId)
  if (!org) {
    throw new NotFoundError('Organization not found')
  }
  return org
}

/** What better-auth enforces when `membershipLimit` is not configured. */
const BETTER_AUTH_MEMBER_LIMIT = 100

/** The effective limit for one organization: its own, else the plugin's number or function. */
export const effectiveMemberLimit = async (
  ctx: any,
  organization: any,
  { enforce = false }: { enforce?: boolean } = {}
): Promise<number> => {
  const own = readOrganizationMemberLimit(organization.metadata)
  if (own !== null) {
    return own
  }
  const configured = orgOptions(ctx).membershipLimit
  if (typeof configured === 'number') {
    return configured
  }
  if (typeof configured === 'function') {
    // better-auth hands the host's callback the signed-in user; there is none
    // here, so a callback that needs one cannot answer: report the plugin's
    // default (or 100) rather than fail the whole listing.
    try {
      const value = await configured(undefined, organization)
      if (typeof value === 'number') return value
    } catch {
      if (enforce) {
        // Deciding whether someone may join needs the real limit: not
        // knowing it must not mean there is none.
        throw new NotImplementedError(
          "This app's member limit depends on a signed-in user, so people cannot be added from here"
        )
      }
    }
    return typeof configured.defaultLimit === 'number'
      ? configured.defaultLimit
      : BETTER_AUTH_MEMBER_LIMIT
  }
  return BETTER_AUTH_MEMBER_LIMIT
}

/** The limit organizations without their own get, if the plugin was configured with one. */
export const defaultMemberLimit = (ctx: any): number => {
  const configured = orgOptions(ctx).membershipLimit
  if (typeof configured === 'number') {
    return configured
  }
  return typeof configured?.defaultLimit === 'number'
    ? configured.defaultLimit
    : BETTER_AUTH_MEMBER_LIMIT
}

/** Creates an organization owned by `ownerId`, through the plugin so its owner member and defaults are made. */
export const createAuthOrganization = async (
  auth: AuthGetter,
  { name, slug, ownerId }: { name: string; slug: string; ownerId: string }
): Promise<string> => {
  const ctx = await context(auth)
  if (!(await ctx.internalAdapter.findUserById(ownerId))) {
    throw new NotFoundError('Owner not found')
  }
  if (await one(ctx, 'organization', 'slug', slug)) {
    throw new ConflictError('That slug is taken')
  }
  const instance = await auth!()
  const created = await callAuthApi(() =>
    instance.api.createOrganization({
      body: { name, slug, userId: ownerId },
    } as any)
  )
  return (created as any).id
}

const lastOwnerGuard = async (
  ctx: any,
  organizationId: string,
  member: any
) => {
  if (
    !String(member.role)
      .split(',')
      .map((r) => r.trim())
      .includes(organizationOwnerRole(ctx))
  ) {
    return
  }
  const members = await ctx.adapter.findMany({
    model: 'member',
    where: [{ field: 'organizationId', value: organizationId }],
    limit: 10000,
  })
  const owners = members.filter((m: any) =>
    String(m.role)
      .split(',')
      .map((r) => r.trim())
      .includes(organizationOwnerRole(ctx))
  )
  if (owners.length <= 1) {
    throw new ConflictError('An organization needs at least one owner')
  }
}

const findMember = async (ctx: any, organizationId: string, userId: string) => {
  const member = await ctx.adapter.findOne({
    model: 'member',
    where: [
      { field: 'organizationId', value: organizationId },
      { field: 'userId', value: userId },
    ],
  })
  if (!member) {
    throw new BadRequestError('That person is not a member of the organization')
  }
  return member
}

/** Changes a member's role. The last owner cannot be demoted. */
export const setAuthOrganizationMemberRole = async (
  auth: AuthGetter,
  {
    organizationId,
    userId,
    role,
  }: { organizationId: string; userId: string; role: string }
): Promise<void> => {
  const ctx = await context(auth)
  assertRoles(ctx, role)
  const member = await findMember(ctx, organizationId, userId)
  if (
    !role
      .split(',')
      .map((r) => r.trim())
      .includes(organizationOwnerRole(ctx))
  ) {
    await lastOwnerGuard(ctx, organizationId, member)
  }
  await ctx.adapter.update({
    model: 'member',
    where: [{ field: 'id', value: member.id }],
    update: { role },
  })
}

const syncTeamCount = async (ctx: any, teamId: string) => {
  const memberCount = await count(ctx, 'teamMember', [
    { field: 'teamId', value: teamId },
  ])
  await ctx.adapter.update({
    model: 'team',
    where: [{ field: 'id', value: teamId }],
    update: { memberCount },
  })
}

/** Removes a member (and their team memberships in it). The last owner cannot be removed. */
export const removeAuthOrganizationMember = async (
  auth: AuthGetter,
  { organizationId, userId }: { organizationId: string; userId: string }
): Promise<void> => {
  const base = await context(auth)
  const member = await findMember(base, organizationId, userId)
  await lastOwnerGuard(base, organizationId, member)
  const hookData = {
    member,
    user: await base.internalAdapter.findUserById(userId),
    organization: await requireOrganization(base, organizationId),
  }
  await runHook(base, 'beforeRemoveMember', hookData)
  await inTransaction(base, async (ctx) => {
    // Teams are a table only when the plugin has them on.
    if (teamsOn(ctx)) {
      const teams = await ctx.adapter.findMany({
        model: 'team',
        where: [{ field: 'organizationId', value: organizationId }],
        limit: 10000,
      })
      for (const team of teams) {
        const removed = await count(ctx, 'teamMember', [
          { field: 'teamId', value: team.id },
          { field: 'userId', value: userId },
        ])
        if (removed) {
          await ctx.adapter.deleteMany({
            model: 'teamMember',
            where: [
              { field: 'teamId', value: team.id },
              { field: 'userId', value: userId },
            ],
          })
          await syncTeamCount(ctx, team.id)
        }
      }
    }
    await ctx.adapter.delete({
      model: 'member',
      where: [{ field: 'id', value: member.id }],
    })
  })
  await runHook(base, 'afterRemoveMember', hookData)
}

const sendInvitationEmail = async (
  ctx: any,
  invitation: any,
  organization: any
): Promise<boolean> => {
  const send = orgOptions(ctx).sendInvitationEmail
  if (typeof send !== 'function') {
    return false
  }
  const inviter = await ctx.internalAdapter.findUserById(invitation.inviterId)
  const member = inviter
    ? await ctx.adapter.findOne({
        model: 'member',
        where: [
          { field: 'organizationId', value: organization.id },
          { field: 'userId', value: inviter.id },
        ],
      })
    : null
  try {
    await send(
      {
        id: invitation.id,
        role: invitation.role,
        email: invitation.email,
        organization,
        invitation,
        inviter: { ...(member ?? {}), user: inviter },
      },
      undefined
    )
    return true
  } catch {
    return false
  }
}

/**
 * Invites someone to an organization (optionally into a team) and sends the
 * plugin's invitation email when it is configured. Refused when the
 * organization is full, the person is already a member, or an invitation to
 * them is already waiting. The inviter is the organization's first owner.
 */
export const inviteToAuthOrganization = async (
  auth: AuthGetter,
  {
    organizationId,
    email,
    role,
    teamId,
  }: { organizationId: string; email: string; role: string; teamId?: string }
): Promise<{ invitationId: string; emailSent: boolean }> =>
  serially(`org:${organizationId}`, async () => {
    const ctx = await context(auth)
    assertRoles(ctx, role)
    if (teamId) {
      requireTeams(ctx)
    }
    const organization = await requireOrganization(ctx, organizationId)
    const normalized = email.trim().toLowerCase()
    const members = await ctx.adapter.findMany({
      model: 'member',
      where: [{ field: 'organizationId', value: organizationId }],
      limit: 10000,
      sortBy: { field: 'createdAt', direction: 'asc' },
    })
    const limit = await effectiveMemberLimit(ctx, organization, {
      enforce: true,
    })
    if (members.length >= limit) {
      throw new ConflictError(
        `${organization.name} is full: it already has ${members.length} of ${limit} members`
      )
    }
    const existing = await ctx.internalAdapter.findUserByEmail(normalized)
    if (existing && members.some((m: any) => m.userId === existing.user.id)) {
      throw new ConflictError('That person is already a member')
    }
    const waiting = await count(ctx, 'invitation', [
      { field: 'organizationId', value: organizationId },
      { field: 'email', value: normalized },
      { field: 'status', value: 'pending' },
    ])
    if (waiting) {
      throw new ConflictError(
        'An invitation to that address is already waiting'
      )
    }
    if (teamId) {
      const team = await one(ctx, 'team', 'id', teamId)
      if (!team || team.organizationId !== organizationId) {
        throw new BadRequestError('That team is not in this organization')
      }
      const maximum = await teamMaximum(ctx, teamId, organizationId)
      if (
        typeof maximum === 'number' &&
        (await count(ctx, 'teamMember', [
          { field: 'teamId', value: teamId },
        ])) >= maximum
      ) {
        throw new ConflictError('That team is full')
      }
    }
    const owner =
      members.find((m: any) =>
        String(m.role)
          .split(',')
          .map((r) => r.trim())
          .includes(organizationOwnerRole(ctx))
      ) ?? members[0]
    if (!owner) {
      throw new BadRequestError(
        'The organization has no members to send the invitation from'
      )
    }
    const hours = orgOptions(ctx).invitationExpiresIn
    const expiresAt = new Date(Date.now() + (hours ?? 60 * 60 * 48) * 1000)
    const invitation = await ctx.adapter.create({
      model: 'invitation',
      data: {
        organizationId,
        email: normalized,
        role,
        status: 'pending',
        expiresAt,
        createdAt: new Date(),
        inviterId: owner.userId,
        ...(teamId ? { teamId } : {}),
      },
    })
    // Two invitations racing past the check above: only the oldest stays.
    const waitingRows: any[] = await ctx.adapter.findMany({
      model: 'invitation',
      where: [
        { field: 'organizationId', value: organizationId },
        { field: 'email', value: normalized },
        { field: 'status', value: 'pending' },
      ],
      limit: 1000,
    })
    if (oldestFirst(waitingRows)[0]?.id !== invitation.id) {
      await ctx.adapter.delete({
        model: 'invitation',
        where: [{ field: 'id', value: invitation.id }],
      })
      throw new ConflictError(
        'An invitation to that address is already waiting'
      )
    }
    const emailSent = await sendInvitationEmail(ctx, invitation, organization)
    return { invitationId: invitation.id, emailSent }
  })

const findInvitation = async (ctx: any, invitationId: string) => {
  const invitation = await one(ctx, 'invitation', 'id', invitationId)
  if (!invitation) {
    throw new NotFoundError('Invitation not found')
  }
  return invitation
}

/** Cancels a waiting invitation. */
export const cancelAuthInvitation = async (
  auth: AuthGetter,
  invitationId: string
): Promise<void> => {
  const ctx = await context(auth)
  const invitation = await findInvitation(ctx, invitationId)
  if (invitation.status !== 'pending') {
    throw new BadRequestError('Only a waiting invitation can be cancelled')
  }
  await ctx.adapter.update({
    model: 'invitation',
    where: [{ field: 'id', value: invitationId }],
    update: { status: 'canceled' },
  })
}

/** Sends a waiting (or lapsed) invitation again, with a fresh expiry. */
export const resendAuthInvitation = async (
  auth: AuthGetter,
  invitationId: string
): Promise<{ emailSent: boolean }> => {
  const ctx = await context(auth)
  const invitation = await findInvitation(ctx, invitationId)
  if (invitation.status !== 'pending') {
    throw new BadRequestError('Only a waiting invitation can be sent again')
  }
  const organization = await requireOrganization(ctx, invitation.organizationId)
  const expiresAt = new Date(
    Date.now() + (orgOptions(ctx).invitationExpiresIn ?? 60 * 60 * 48) * 1000
  )
  await ctx.adapter.update({
    model: 'invitation',
    where: [{ field: 'id', value: invitationId }],
    update: { expiresAt },
  })
  return {
    emailSent: await sendInvitationEmail(
      ctx,
      { ...invitation, expiresAt },
      organization
    ),
  }
}

/** Sets (or, with `null`, clears) an organization's own member limit, kept in its metadata. */
export const setAuthOrganizationMemberLimit = async (
  auth: AuthGetter,
  { organizationId, limit }: { organizationId: string; limit: number | null }
): Promise<void> => {
  const ctx = await context(auth)
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
    throw new BadRequestError('The limit must be a whole number of at least 1')
  }
  const organization = await requireOrganization(ctx, organizationId)
  let metadata: Record<string, unknown> = {}
  try {
    const raw = organization.metadata
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (parsed && typeof parsed === 'object') {
      metadata = { ...parsed }
    }
  } catch {
    // Unreadable metadata is replaced rather than blocking the change.
  }
  if (limit === null) {
    delete metadata.memberLimit
  } else {
    metadata.memberLimit = limit
  }
  await ctx.adapter.update({
    model: 'organization',
    where: [{ field: 'id', value: organizationId }],
    update: {
      metadata: Object.keys(metadata).length ? JSON.stringify(metadata) : null,
    },
  })
}

/** The most people a team may hold, or undefined when the plugin sets none (or its callback needs a session we do not have). */
const teamMaximum = async (
  ctx: any,
  teamId: string,
  organizationId: string
) => {
  const configured = orgOptions(ctx).teams?.maximumMembersPerTeam
  if (typeof configured === 'function') {
    try {
      const value = await configured({ teamId, organizationId })
      return typeof value === 'number' ? value : undefined
    } catch {
      // The host's limit depends on who is asking and nobody is signed in
      // here: not knowing it must not mean there is none.
      throw new NotImplementedError(
        "This app's team size limit depends on a signed-in user, so people cannot be added to teams from here"
      )
    }
  }
  return typeof configured === 'number' ? configured : undefined
}

/** Runs one of the plugin's organization hooks, if the app set it; a refusal passes through as the app's error. */
const runHook = async (ctx: any, name: string, payload: any): Promise<any> => {
  const hook = orgOptions(ctx).organizationHooks?.[name]
  if (typeof hook !== 'function') return undefined
  return await callAuthApi(() => hook(payload))
}

/**
 * One at a time per key within this process, so two requests for the same
 * organization cannot interleave their check and their write. Across several
 * processes the rows' order (see the checks after each write) is what decides.
 */
const queues = new Map<string, Promise<unknown>>()
const serially = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  const previous = queues.get(key) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  const tail = run.catch(() => undefined)
  queues.set(key, tail)
  try {
    return await run
  } finally {
    if (queues.get(key) === tail) queues.delete(key)
  }
}

/** Rows oldest first, ties broken by id, so every racer agrees on the order. */
const oldestFirst = <T extends { createdAt?: unknown; id: string }>(
  rows: T[]
): T[] =>
  [...rows].sort(
    (a, b) =>
      (new Date(a.createdAt as any).getTime() || 0) -
        (new Date(b.createdAt as any).getTime() || 0) ||
      String(a.id).localeCompare(String(b.id))
  )

const teamsOn = (ctx: any): boolean => Boolean(orgOptions(ctx).teams?.enabled)

/**
 * Runs `fn` in one transaction when the adapter has them, with a context whose
 * adapter is the transactional one, so a cascade is all or nothing.
 */
const inTransaction = async <T>(
  ctx: any,
  fn: (ctx: any) => Promise<T>
): Promise<T> =>
  typeof ctx.adapter.transaction === 'function'
    ? ctx.adapter.transaction((adapter: any) => fn({ ...ctx, adapter }))
    : fn(ctx)

/** Points sessions that have this organization or team active at nothing, so they do not dangle. */
const clearActive = async (
  ctx: any,
  field: 'activeOrganizationId' | 'activeTeamId',
  id: string
) => {
  // A schema without the column (teams off has no activeTeamId) has nothing to
  // clear, and a failed statement would poison a Postgres transaction.
  if (!ctx.tables?.session?.fields?.[field]) {
    return
  }
  await ctx.adapter.updateMany({
    model: 'session',
    where: [{ field, value: id }],
    update: { [field]: null },
  })
}

const requireTeams = (ctx: any) => {
  if (!orgOptions(ctx).teams?.enabled) {
    throw new NotImplementedError(
      'Teams are not turned on for the organization plugin'
    )
  }
}

/** Creates a team in an organization. */
export const createAuthTeam = async (
  auth: AuthGetter,
  { organizationId, name }: { organizationId: string; name: string }
): Promise<string> => {
  const ctx = await context(auth)
  requireTeams(ctx)
  await requireOrganization(ctx, organizationId)
  if (!name.trim()) {
    throw new BadRequestError('A team needs a name')
  }
  const team = await ctx.adapter.create({
    model: 'team',
    data: {
      name: name.trim(),
      organizationId,
      memberCount: 0,
      createdAt: new Date(),
    },
  })
  return team.id
}

const membershipKey = async (teamId: string, userId: string) => {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([teamId, userId]))
  )
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/** Adds an organization member to a team. Refuses someone who is not a member of the team's organization. */
export const addAuthTeamMember = async (
  auth: AuthGetter,
  { teamId, userId }: { teamId: string; userId: string }
): Promise<void> => {
  const ctx = await context(auth)
  requireTeams(ctx)
  const team = await one(ctx, 'team', 'id', teamId)
  if (!team) {
    throw new NotFoundError('Team not found')
  }
  const member = await ctx.adapter.findOne({
    model: 'member',
    where: [
      { field: 'organizationId', value: team.organizationId },
      { field: 'userId', value: userId },
    ],
  })
  if (!member) {
    throw new BadRequestError(
      "That person is not a member of this team's organization, so they cannot join the team"
    )
  }
  const already = await count(ctx, 'teamMember', [
    { field: 'teamId', value: teamId },
    { field: 'userId', value: userId },
  ])
  if (already) {
    return
  }
  const maximum = await teamMaximum(ctx, teamId, team.organizationId)
  const full = async () =>
    typeof maximum === 'number' &&
    (await count(ctx, 'teamMember', [{ field: 'teamId', value: teamId }])) >=
      maximum
  if (await full()) {
    throw new ConflictError('That team is full')
  }
  try {
    await ctx.adapter.create({
      model: 'teamMember',
      data: {
        teamId,
        userId,
        membershipKey: await membershipKey(teamId, userId),
        createdAt: new Date(),
      },
    })
  } catch (error) {
    // A concurrent add of the same person hits the unique key: they are in, which is the goal.
    if (
      await count(ctx, 'teamMember', [
        { field: 'teamId', value: teamId },
        { field: 'userId', value: userId },
      ])
    ) {
      return
    }
    throw error
  }
  // Two adds racing past the check above can overshoot; the later one backs out.
  if (typeof maximum === 'number') {
    const total = await count(ctx, 'teamMember', [
      { field: 'teamId', value: teamId },
    ])
    if (total > maximum) {
      await ctx.adapter.deleteMany({
        model: 'teamMember',
        where: [
          { field: 'teamId', value: teamId },
          { field: 'userId', value: userId },
        ],
      })
      await syncTeamCount(ctx, teamId)
      throw new ConflictError('That team is full')
    }
  }
  await syncTeamCount(ctx, teamId)
}

/** Takes someone out of a team. */
export const removeAuthTeamMember = async (
  auth: AuthGetter,
  { teamId, userId }: { teamId: string; userId: string }
): Promise<void> => {
  const ctx = await context(auth)
  requireTeams(ctx)
  if (!(await one(ctx, 'team', 'id', teamId))) {
    throw new NotFoundError('Team not found')
  }
  await ctx.adapter.deleteMany({
    model: 'teamMember',
    where: [
      { field: 'teamId', value: teamId },
      { field: 'userId', value: userId },
    ],
  })
  await syncTeamCount(ctx, teamId)
}

/**
 * Deletes an organization with its members, teams, team memberships and
 * invitations. Done through the adapter in dependency order: the plugin's own
 * delete endpoint needs the owner's session.
 */
export const deleteAuthOrganization = async (
  auth: AuthGetter,
  organizationId: string
): Promise<void> => {
  const base = await context(auth)
  if (orgOptions(base).disableOrganizationDeletion) {
    throw new ForbiddenError(
      'This app does not allow organizations to be deleted'
    )
  }
  await requireOrganization(base, organizationId)
  await inTransaction(base, async (ctx) => {
    if (teamsOn(ctx)) {
      const teams = await ctx.adapter.findMany({
        model: 'team',
        where: [{ field: 'organizationId', value: organizationId }],
        limit: 100000,
      })
      if (teams.length) {
        await ctx.adapter.deleteMany({
          model: 'teamMember',
          where: [
            {
              field: 'teamId',
              operator: 'in',
              value: teams.map((t: any) => t.id),
            },
          ],
        })
        await ctx.adapter.deleteMany({
          model: 'team',
          where: [{ field: 'organizationId', value: organizationId }],
        })
        for (const team of teams) {
          await clearActive(ctx, 'activeTeamId', team.id)
        }
      }
    }
    for (const model of ['invitation', 'member']) {
      await ctx.adapter.deleteMany({
        model,
        where: [{ field: 'organizationId', value: organizationId }],
      })
    }
    await clearActive(ctx, 'activeOrganizationId', organizationId)
    await ctx.adapter.delete({
      model: 'organization',
      where: [{ field: 'id', value: organizationId }],
    })
  })
}

/**
 * Adds a person straight to an organization, without an invitation: the same
 * role and member-limit checks as an invitation, and an existing member is a
 * conflict.
 */
export const addAuthOrganizationMember = async (
  auth: AuthGetter,
  {
    organizationId,
    userId,
    role,
  }: { organizationId: string; userId: string; role: string }
): Promise<void> =>
  serially(`org:${organizationId}`, async () => {
    const ctx = await context(auth)
    assertRoles(ctx, role)
    const organization = await requireOrganization(ctx, organizationId)
    const user = await ctx.internalAdapter.findUserById(userId)
    if (!user) {
      throw new NotFoundError('User not found')
    }
    const limit = await effectiveMemberLimit(ctx, organization, {
      enforce: true,
    })
    const hooked = await runHook(ctx, 'beforeAddMember', {
      member: { userId, organizationId, role },
      user,
      organization,
    })
    if (
      await count(ctx, 'member', [
        { field: 'organizationId', value: organizationId },
        { field: 'userId', value: userId },
      ])
    ) {
      throw new ConflictError('That person is already a member')
    }
    const members = await count(ctx, 'member', [
      { field: 'organizationId', value: organizationId },
    ])
    if (members >= limit) {
      throw new ConflictError(
        `${organization.name} is full: it already has ${members} of ${limit} members`
      )
    }
    const created = await ctx.adapter.create({
      model: 'member',
      data: {
        organizationId,
        userId,
        role,
        ...(hooked?.data ?? {}),
        createdAt: new Date(),
      },
    })
    // Two adds can pass the checks above together. Once both rows are in, every
    // racer sees the same order (oldest first, then by id): a row that is a
    // second one for the person, or sits past the limit, removes only itself.
    const rows: any[] = await ctx.adapter.findMany({
      model: 'member',
      where: [{ field: 'organizationId', value: organizationId }],
      limit: 100000,
    })
    const ordered = oldestFirst(rows)
    const position = ordered.findIndex((row) => row.id === created.id)
    const duplicate = ordered
      .slice(0, position)
      .some((row) => row.userId === userId)
    if (duplicate || position >= limit) {
      await ctx.adapter.delete({
        model: 'member',
        where: [{ field: 'id', value: created.id }],
      })
      throw new ConflictError(
        duplicate
          ? 'That person is already a member'
          : `${organization.name} is full`
      )
    }
    await runHook(ctx, 'afterAddMember', {
      member: created,
      user,
      organization,
    })
  })

/** Deletes a team and its memberships. The people stay in the organization. */
export const deleteAuthTeam = async (
  auth: AuthGetter,
  teamId: string
): Promise<void> => {
  const base = await context(auth)
  requireTeams(base)
  const team = await one(base, 'team', 'id', teamId)
  if (!team) {
    throw new NotFoundError('Team not found')
  }
  if (!orgOptions(base).teams?.allowRemovingAllTeams) {
    const siblings = await count(base, 'team', [
      { field: 'organizationId', value: team.organizationId },
    ])
    if (siblings <= 1) {
      throw new ConflictError("An organization's last team cannot be deleted")
    }
  }
  const teamHook = {
    team,
    user: undefined,
    organization: await requireOrganization(base, team.organizationId),
  }
  await runHook(base, 'beforeDeleteTeam', teamHook)
  await inTransaction(base, async (ctx) => {
    await ctx.adapter.deleteMany({
      model: 'teamMember',
      where: [{ field: 'teamId', value: teamId }],
    })
    // An invitation into several teams keeps the others (better-auth stores
    // them comma-joined); one left with none is kept, into no team.
    const invitations = await ctx.adapter.findMany({
      model: 'invitation',
      where: [{ field: 'organizationId', value: team.organizationId }],
      limit: 100000,
    })
    for (const invitation of invitations) {
      if (!invitation.teamId) continue
      const ids = String(invitation.teamId).split(',')
      if (!ids.includes(teamId)) continue
      const rest = ids.filter((id) => id !== teamId)
      await ctx.adapter.update({
        model: 'invitation',
        where: [{ field: 'id', value: invitation.id }],
        update: { teamId: rest.length ? rest.join(',') : null },
      })
    }
    await clearActive(ctx, 'activeTeamId', teamId)
    await ctx.adapter.delete({
      model: 'team',
      where: [{ field: 'id', value: teamId }],
    })
  })
  await runHook(base, 'afterDeleteTeam', teamHook)
}
