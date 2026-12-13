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
 *
 * What is and is not guaranteed under concurrency is in
 * knowledge/decisions/organization-admin-checks-are-serialized-per-process.md.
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

const PAGE = 1000

/** Rows matching `where`, a page at a time, so no fixed cap decides anything. */
async function* rowsOf(
  ctx: any,
  model: string,
  where: any[],
  sortBy: { field: string; direction: 'asc' | 'desc' } = {
    field: 'id',
    direction: 'asc',
  }
): AsyncGenerator<any> {
  for (let offset = 0; ; offset += PAGE) {
    const page: any[] = await ctx.adapter.findMany({
      model,
      where,
      limit: PAGE,
      offset,
      sortBy,
    })
    yield* page
    if (page.length < PAGE) return
  }
}

const everyRow = async (ctx: any, model: string, where: any[]) => {
  const rows: any[] = []
  for await (const row of rowsOf(ctx, model, where)) rows.push(row)
  return rows
}

const hasRole = (member: any, role: string) =>
  String(member.role)
    .split(',')
    .map((r) => r.trim())
    .includes(role)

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
  { enforce = false, user }: { enforce?: boolean; user?: unknown } = {}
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
    // better-auth hands the host's callback a user: the one being added on a
    // direct add (as its own add endpoint does), otherwise the signed-in one.
    // A listing or an invitation has neither, so a callback that needs one
    // cannot answer: report the plugin's default (or 100) for a listing.
    try {
      const value = await configured(user, organization)
      if (typeof value === 'number') return value
    } catch (error) {
      if (enforce && user !== undefined) {
        throw error
      }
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
  const owner = organizationOwnerRole(ctx)
  if (!hasRole(member, owner)) {
    return
  }
  // Roles are comma-joined, so owners cannot be counted by the adapter: read
  // every member until a second owner turns up.
  let owners = 0
  for await (const row of rowsOf(ctx, 'member', [
    { field: 'organizationId', value: organizationId },
  ])) {
    if (hasRole(row, owner) && ++owners > 1) return
  }
  throw new ConflictError('An organization needs at least one owner')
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
  await serially(`org:${organizationId}`, async () => {
    const member = await findMember(ctx, organizationId, userId)
    if (!hasRole({ role }, organizationOwnerRole(ctx))) {
      await lastOwnerGuard(ctx, organizationId, member)
    }
    await ctx.adapter.update({
      model: 'member',
      where: [{ field: 'id', value: member.id }],
      update: { role },
    })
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
  // Hooks run outside the organization's queue: one that calls back into
  // this organization would otherwise wait on itself.
  await runHook(base, 'beforeRemoveMember', hookData)
  await serially(`org:${organizationId}`, async () => {
    const current = await findMember(base, organizationId, userId)
    await lastOwnerGuard(base, organizationId, current)
    await removeMemberRows(base, organizationId, userId, current.id)
  })
  await runAfterHook(base, 'afterRemoveMember', hookData)
}

/** The member row goes last, so without a real transaction a retry finishes the job. */
const removeMemberRows = (
  base: any,
  organizationId: string,
  userId: string,
  memberId: string
) =>
  inTransaction(base, async (ctx) => {
    // Teams are a table only when the plugin has them on.
    if (teamsOn(ctx)) {
      const teams = await everyRow(ctx, 'team', [
        { field: 'organizationId', value: organizationId },
      ])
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
      where: [{ field: 'id', value: memberId }],
    })
  })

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
): Promise<{ invitationId: string; emailSent: boolean }> => {
  const ctx = await context(auth)
  assertRoles(ctx, role)
  if (teamId) {
    requireTeams(ctx)
  }
  const { invitation, organization } = await serially(
    `org:${organizationId}`,
    async () => {
      const organization = await requireOrganization(ctx, organizationId)
      const normalized = email.trim().toLowerCase()
      const members = await count(ctx, 'member', [
        { field: 'organizationId', value: organizationId },
      ])
      const limit = await effectiveMemberLimit(ctx, organization, {
        enforce: true,
      })
      if (members >= limit) {
        throw new ConflictError(
          `${organization.name} is full: it already has ${members} of ${limit} members`
        )
      }
      const existing = await ctx.internalAdapter.findUserByEmail(normalized)
      if (
        existing &&
        (await count(ctx, 'member', [
          { field: 'organizationId', value: organizationId },
          { field: 'userId', value: existing.user.id },
        ]))
      ) {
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
      const inviter = await inviterOf(ctx, organizationId)
      if (!inviter) {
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
          inviterId: inviter.userId,
          ...(teamId ? { teamId } : {}),
        },
      })
      // Two invitations racing past the check above: only the oldest stays.
      const waitingRows: any[] = await undoIfThrows(
        ctx,
        'invitation',
        invitation.id,
        () =>
          everyRow(ctx, 'invitation', [
            { field: 'organizationId', value: organizationId },
            { field: 'email', value: normalized },
            { field: 'status', value: 'pending' },
          ])
      )
      if (oldestFirst(waitingRows)[0]?.id !== invitation.id) {
        await ctx.adapter.delete({
          model: 'invitation',
          where: [{ field: 'id', value: invitation.id }],
        })
        throw new ConflictError(
          'An invitation to that address is already waiting'
        )
      }
      return { invitation, organization }
    }
  )
  // Sent outside the organization's queue: a mailer that calls back into
  // this organization would otherwise wait on itself.
  const emailSent = await sendInvitationEmail(ctx, invitation, organization)
  return { invitationId: invitation.id, emailSent }
}

/** The member an invitation is sent from: the oldest owner, else the oldest member. */
const inviterOf = async (ctx: any, organizationId: string) => {
  const owner = organizationOwnerRole(ctx)
  let first: any
  for await (const row of rowsOf(
    ctx,
    'member',
    [{ field: 'organizationId', value: organizationId }],
    { field: 'createdAt', direction: 'asc' }
  )) {
    if (hasRole(row, owner)) return row
    first ??= row
  }
  return first
}

/**
 * Runs the check that follows a write. If the check itself fails, the row it
 * was checking is taken out again before the error goes on, so a retry does
 * not meet its own half-finished attempt as a conflict.
 */
const undoIfThrows = async <T>(
  ctx: any,
  model: string,
  id: string,
  check: () => Promise<T>
): Promise<T> => {
  try {
    return await check()
  } catch (error) {
    await Promise.resolve(
      ctx.adapter.delete({ model, where: [{ field: 'id', value: id }] })
    ).catch(() => undefined)
    throw error
  }
}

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
 * Runs an after-hook once the change is saved. The change stands whatever the
 * hook does, and a retry would only meet the saved change as a conflict, so a
 * failing after-hook is logged on better-auth's logger instead of failing the
 * call.
 */
const runAfterHook = async (ctx: any, name: string, payload: any) => {
  try {
    await runHook(ctx, name, payload)
  } catch (error) {
    ;(ctx.logger ?? console).error(
      `organizationHooks.${name} failed after the change was saved`,
      error
    )
  }
}

/**
 * One at a time per key within this process, so two requests for the same
 * organization cannot interleave their check and their write. Only the check
 * and the write run inside: hooks and emails run outside, so one that calls
 * back into the same organization does not wait on itself. Across several
 * processes nothing here is shared, so the rows' order (see the checks after
 * each write) is what decides where there is such a check, and nothing does
 * where there is not.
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
 * Whether the adapter rolls back. better-auth gives every adapter a
 * `transaction()`, but with its `transaction` config off that only runs the
 * callback against the adapter itself, so the config is what tells.
 */
export const hasRealTransactions = (ctx: any): boolean => {
  if (typeof ctx.adapter?.transaction !== 'function') return false
  const config = ctx.adapter.options?.adapterConfig
  return config ? Boolean(config.transaction) : true
}

/**
 * Runs `fn` in one transaction when the adapter has real ones, with a context
 * whose adapter is the transactional one, so a cascade is all or nothing.
 * Without them every cascade here deletes the row the call is about last, so
 * a failure part way leaves that row in place and the same call run again
 * finishes the job.
 */
const inTransaction = async <T>(
  ctx: any,
  fn: (ctx: any) => Promise<T>
): Promise<T> =>
  hasRealTransactions(ctx)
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

type StoredSessionUpdate = { token: string; update: Record<string, null> }

/**
 * Sessions of these people that point at the organization or its teams, when
 * better-auth keeps sessions in secondary storage: it reads them from there
 * before the database, so the bulk update in clearActive does not reach them.
 * Collected before the cascade, while a database-backed listing still shows
 * the ids, and written by {@link clearStoredSessions} once it has committed.
 */
const storedSessionsPointingAt = async (
  ctx: any,
  userIds: string[],
  { organizationId, teamIds }: { organizationId?: string; teamIds: string[] }
): Promise<StoredSessionUpdate[]> => {
  if (!ctx.options?.secondaryStorage) return []
  const updates: StoredSessionUpdate[] = []
  for (const userId of new Set(userIds)) {
    for (const session of await ctx.internalAdapter.listSessions(userId)) {
      const update: Record<string, null> = {}
      if (organizationId && session.activeOrganizationId === organizationId) {
        update.activeOrganizationId = null
      }
      if (session.activeTeamId && teamIds.includes(session.activeTeamId)) {
        update.activeTeamId = null
      }
      if (Object.keys(update).length) {
        updates.push({ token: session.token, update })
      }
    }
  }
  return updates
}

const clearStoredSessions = async (
  ctx: any,
  updates: StoredSessionUpdate[]
) => {
  for (const { token, update } of updates) {
    await ctx.internalAdapter.updateSession(token, update)
  }
}

const memberUserIds = async (ctx: any, organizationId: string) =>
  (
    await everyRow(ctx, 'member', [
      { field: 'organizationId', value: organizationId },
    ])
  ).map((m: any) => m.userId as string)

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
  const stored = await serially(`org:${organizationId}`, async () => {
    await requireOrganization(base, organizationId)
    const teamIds = teamsOn(base)
      ? (
          await everyRow(base, 'team', [
            { field: 'organizationId', value: organizationId },
          ])
        ).map((t: any) => t.id as string)
      : []
    const stored = await storedSessionsPointingAt(
      base,
      await memberUserIds(base, organizationId),
      { organizationId, teamIds }
    )
    await inTransaction(base, async (ctx) => {
      if (teamsOn(ctx)) {
        const teams = await everyRow(ctx, 'team', [
          { field: 'organizationId', value: organizationId },
        ])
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
    return stored
  })
  await clearStoredSessions(base, stored)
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
): Promise<void> => {
  const ctx = await context(auth)
  assertRoles(ctx, role)
  const organization = await requireOrganization(ctx, organizationId)
  const user = await ctx.internalAdapter.findUserById(userId)
  if (!user) {
    throw new NotFoundError('User not found')
  }
  const limit = await effectiveMemberLimit(ctx, organization, {
    enforce: true,
    user,
  })
  // Outside the organization's queue, so a hook that calls back into this
  // organization does not wait on itself; the checks below run after it.
  const hooked = await runHook(ctx, 'beforeAddMember', {
    member: { userId, organizationId, role },
    user,
    organization,
  })
  const created = await serially(`org:${organizationId}`, async () => {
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
        role,
        // The hook may add fields, but not move the row to another person or
        // organization than the one just checked.
        ...(hooked?.data ?? {}),
        organizationId,
        userId,
        createdAt: new Date(),
      },
    })
    // Two adds can pass the checks above together. Once both rows are in, every
    // racer sees the same order (oldest first, then by id): a row that is a
    // second one for the person, or sits past the limit, removes only itself.
    const rows: any[] = await undoIfThrows(ctx, 'member', created.id, () =>
      everyRow(ctx, 'member', [
        { field: 'organizationId', value: organizationId },
      ])
    )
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
    return created
  })
  await runAfterHook(ctx, 'afterAddMember', {
    member: created,
    user,
    organization,
  })
}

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
  const organizationId: string = team.organizationId
  await lastTeamGuard(base, organizationId)
  const teamHook = {
    team,
    user: undefined,
    organization: await requireOrganization(base, organizationId),
  }
  // Outside the organization's queue, so a hook that calls back into this
  // organization does not wait on itself; the checks are made again below.
  await runHook(base, 'beforeDeleteTeam', teamHook)
  const stored = await serially(`org:${organizationId}`, async () => {
    if (!(await one(base, 'team', 'id', teamId))) {
      throw new NotFoundError('Team not found')
    }
    await lastTeamGuard(base, organizationId)
    const stored = await storedSessionsPointingAt(
      base,
      await memberUserIds(base, organizationId),
      { teamIds: [teamId] }
    )
    // The team row goes last, so without a real transaction a retry finishes the job.
    await inTransaction(base, async (ctx) => {
      await ctx.adapter.deleteMany({
        model: 'teamMember',
        where: [{ field: 'teamId', value: teamId }],
      })
      // An invitation into several teams keeps the others (better-auth stores
      // them comma-joined); one left with none is kept, into no team.
      const invitations = (
        await everyRow(ctx, 'invitation', [
          { field: 'organizationId', value: organizationId },
        ])
      ).filter(
        (invitation: any) =>
          invitation.teamId &&
          String(invitation.teamId).split(',').includes(teamId)
      )
      for (const invitation of invitations) {
        const rest = String(invitation.teamId)
          .split(',')
          .filter((id) => id !== teamId)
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
    return stored
  })
  await clearStoredSessions(base, stored)
  await runAfterHook(base, 'afterDeleteTeam', teamHook)
}

const lastTeamGuard = async (ctx: any, organizationId: string) => {
  if (orgOptions(ctx).teams?.allowRemovingAllTeams) return
  const siblings = await count(ctx, 'team', [
    { field: 'organizationId', value: organizationId },
  ])
  if (siblings <= 1) {
    throw new ConflictError("An organization's last team cannot be deleted")
  }
}
