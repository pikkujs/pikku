import {
  mustUseTwoFactor,
  parseSignInPolicy,
  SIGN_IN_POLICY_VARIABLE,
  type SignInPolicy,
} from '@pikku/better-auth'

/** Users read into memory when the directory is filtered, searched or counted. */
export const DIRECTORY_CEILING = 5000

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export type UserKind = 'person' | 'bot' | 'guest'

/** The plugin ids a feature is detected by. */
const FEATURE_PLUGIN_IDS = {
  organizations: ['organization'],
  apiKeys: ['api-key'],
  machineUsers: ['pikku-machine-user'],
  anonymous: ['anonymous'],
  twoFactor: ['two-factor'],
  passkeys: ['passkey'],
  username: ['username'],
  lastLoginMethod: ['last-login-method'],
  oauthProvider: ['oauth-provider'],
  deviceAuthorization: ['device-authorization'],
} as const

export type Features = Record<keyof typeof FEATURE_PLUGIN_IDS, boolean>

/** The ids of the plugins the live better-auth instance was built with. */
export const pluginIds = (ctx: any): string[] =>
  (ctx.options?.plugins ?? [])
    .map((plugin: any) => plugin?.id)
    .filter((id: unknown): id is string => typeof id === 'string')

/**
 * Which features the live instance has, read from its plugins. A host that
 * declares a `machineUser` column itself (before `pikkuMachineUser()` existed)
 * counts as having machine users too.
 */
export const detectFeatures = (ctx: any): Features => {
  const ids = new Set(pluginIds(ctx))
  const features = Object.fromEntries(
    Object.entries(FEATURE_PLUGIN_IDS).map(([name, wanted]) => [
      name,
      wanted.some((id) => ids.has(id)),
    ])
  ) as Features
  if (!features.machineUsers && ctx.tables?.user?.fields?.machineUser) {
    features.machineUsers = true
  }
  return features
}

/** A bot is a machine user; a guest is an anonymous-plugin user; everyone else is a person. */
export const userKind = (row: any): UserKind =>
  row.machineUser === true
    ? 'bot'
    : row.isAnonymous === true
      ? 'guest'
      : 'person'

export const toIso = (value: unknown): string | undefined => {
  if (value === undefined || value === null || value === '') {
    return undefined
  }
  const date = new Date(value as any)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

const toTime = (value: unknown): number | undefined => {
  const iso = toIso(value)
  return iso ? new Date(iso).getTime() : undefined
}

/** A ban that has not lapsed. */
export const isPaused = (row: any, now: number): boolean =>
  row.banned === true &&
  (!row.banExpires || (toTime(row.banExpires) ?? 0) > now)

/** The lock on a user's two-step sign-in, if it is still in force. */
export const lockedUntilOf = (
  twoFactorRow: any,
  now: number
): number | undefined => {
  const until = toTime(twoFactorRow?.lockedUntil)
  return until !== undefined && until > now ? until : undefined
}

/** What the directory knows about one user beyond their row. */
export interface UserSummary {
  row: any
  kind: UserKind
  roles: string[]
  lastSignedInAt?: number
  lockedUntil?: number
  twoFactorEnabled: boolean
  mustUseTwoFactor: boolean
  paused: boolean
}

export type UserState =
  'lockedOut' | 'paused' | 'needTwoFactor' | 'activeThisWeek'

export const needsTwoFactorSetup = (summary: UserSummary): boolean =>
  summary.mustUseTwoFactor && !summary.twoFactorEnabled

export const inState = (
  summary: UserSummary,
  state: UserState,
  now: number
): boolean => {
  switch (state) {
    case 'lockedOut':
      return summary.lockedUntil !== undefined
    case 'paused':
      return summary.paused
    case 'needTwoFactor':
      return needsTwoFactorSetup(summary)
    case 'activeThisWeek':
      return (
        summary.lastSignedInAt !== undefined &&
        summary.lastSignedInAt >= now - WEEK_MS
      )
  }
}

/** The directory-wide numbers a sidebar shows. */
export const computeCounts = (
  summaries: UserSummary[],
  features: Pick<Features, 'anonymous' | 'machineUsers'>,
  now: number
) => {
  const count = (state: UserState) =>
    summaries.filter((summary) => inState(summary, state, now)).length
  return {
    everyone: summaries.length,
    thisWeek: count('activeThisWeek'),
    lockedOut: count('lockedOut'),
    paused: count('paused'),
    needTwoFactor: count('needTwoFactor'),
    ...(features.anonymous
      ? { guests: summaries.filter((s) => s.kind === 'guest').length }
      : {}),
    ...(features.machineUsers
      ? { bots: summaries.filter((s) => s.kind === 'bot').length }
      : {}),
  }
}

/** Whether a summary passes a directory filter (the cross-table `organizationId` is applied by the caller). */
export const matchesFilter = (
  summary: UserSummary,
  filter: {
    kind?: UserKind
    role?: string
    signedInWith?: string
    state?: UserState
  },
  now: number
): boolean =>
  (!filter.kind || summary.kind === filter.kind) &&
  (!filter.role || summary.roles.includes(filter.role)) &&
  (!filter.signedInWith ||
    summary.row.lastLoginMethod === filter.signedInWith) &&
  (!filter.state || inState(summary, filter.state, now))

/** Whether a row matches a search by email, name or username. */
export const matchesSearch = (row: any, search: string): boolean => {
  const needle = search.toLowerCase()
  return [row.email, row.name, row.username, row.displayUsername].some(
    (value) => typeof value === 'string' && value.toLowerCase().includes(needle)
  )
}

/** Reads rows, answering `[]` when the table is not there instead of throwing. */
export const safeFindMany = async (
  ctx: any,
  args: Record<string, unknown>
): Promise<any[]> => {
  try {
    return ((await ctx.adapter.findMany(args)) as any[]) ?? []
  } catch {
    return []
  }
}

/** The app's sign-in policy; the default (nothing required) when unset or unreadable. */
export const readSignInPolicy = async (
  variables:
    | {
        has: (n: string) => boolean | Promise<boolean>
        get: (n: string) => unknown
      }
    | undefined
): Promise<SignInPolicy> => {
  try {
    if (!variables || !(await variables.has(SIGN_IN_POLICY_VARIABLE))) {
      return parseSignInPolicy(undefined)
    }
    return parseSignInPolicy(await variables.get(SIGN_IN_POLICY_VARIABLE))
  } catch {
    return parseSignInPolicy(undefined)
  }
}

/**
 * Gathers what the directory knows about each of `rows` with one query per
 * source: sessions, two-step rows and roles. A source the instance lacks leaves
 * its fields empty.
 */
export const summarize = async (
  ctx: any,
  rows: any[],
  deps: {
    features: Features
    policy: SignInPolicy
    /** Roles cost a query: only read them when someone will look at them. */
    needRoles?: boolean
    scopeService?: {
      listRolesForUsers: (ids: string[]) => Promise<Record<string, string[]>>
    }
  },
  now: number
): Promise<UserSummary[]> => {
  if (rows.length === 0) {
    return []
  }
  const ids = rows.map((row) => row.id)
  const inIds = [{ field: 'userId', operator: 'in', value: ids }]

  const [sessions, twoFactors, roles] = await Promise.all([
    safeFindMany(ctx, {
      model: 'session',
      where: inIds,
      select: ['userId', 'createdAt', 'updatedAt'],
      limit: 100000,
    }),
    deps.features.twoFactor
      ? safeFindMany(ctx, {
          model: 'twoFactor',
          where: inIds,
          select: ['userId', 'lockedUntil'],
          limit: ids.length,
        })
      : Promise.resolve([]),
    deps.scopeService && deps.needRoles !== false
      ? deps.scopeService.listRolesForUsers(ids).catch(() => ({}))
      : Promise.resolve({} as Record<string, string[]>),
  ])

  const lastSeen = new Map<string, number>()
  for (const session of sessions) {
    const at = Math.max(
      toTime(session.updatedAt) ?? 0,
      toTime(session.createdAt) ?? 0
    )
    if (at > (lastSeen.get(session.userId) ?? 0)) {
      lastSeen.set(session.userId, at)
    }
  }
  const locks = new Map<string, number>()
  for (const twoFactor of twoFactors) {
    const until = lockedUntilOf(twoFactor, now)
    if (until !== undefined) {
      locks.set(twoFactor.userId, until)
    }
  }

  return rows.map((row) => {
    const userRoles = (
      (roles as Record<string, string[]>)[row.id] ?? []
    ).slice()
    return {
      row,
      kind: userKind(row),
      roles: userRoles,
      lastSignedInAt: lastSeen.get(row.id),
      lockedUntil: locks.get(row.id),
      twoFactorEnabled: row.twoFactorEnabled === true,
      mustUseTwoFactor:
        userKind(row) === 'person' && mustUseTwoFactor(deps.policy, userRoles),
      paused: isPaused(row, now),
    }
  })
}

/** The host's own `user.additionalFields` that may leave the server. */
export const returnedAdditionalFields = (ctx: any): string[] =>
  Object.entries(
    (ctx.options?.user?.additionalFields ?? {}) as Record<string, any>
  )
    .filter(([, attribute]) => attribute?.returned !== false)
    .map(([name]) => name)

/** The names of the users that own `summaries`' bots, by id. */
export const ownerNames = async (
  ctx: any,
  summaries: UserSummary[]
): Promise<Map<string, any>> => {
  const ownerIds = [
    ...new Set(
      summaries
        .map((summary) => summary.row.machineOwnerId)
        .filter((id): id is string => typeof id === 'string' && id !== '')
    ),
  ]
  if (ownerIds.length === 0) {
    return new Map()
  }
  const owners = await safeFindMany(ctx, {
    model: 'user',
    where: [{ field: 'id', operator: 'in', value: ownerIds }],
    limit: ownerIds.length,
  })
  return new Map(owners.map((owner) => [owner.id, owner]))
}

/** One directory row, as `listUsers` and `getUser` both return it. */
export const toUserRow = (
  summary: UserSummary,
  options: {
    additionalFields: string[]
    owners: Map<string, any>
    includeRoles?: boolean
    features: Features
  }
) => {
  const { row } = summary
  const fields: Record<string, unknown> = {}
  for (const name of options.additionalFields) {
    if (row[name] !== undefined && row[name] !== null) {
      fields[name] = row[name]
    }
  }
  const owner = row.machineOwnerId
    ? options.owners.get(row.machineOwnerId)
    : undefined

  return {
    id: row.id,
    email: row.email,
    name: row.name ?? undefined,
    image: row.image ?? undefined,
    createdAt: toIso(row.createdAt),
    banned: typeof row.banned === 'boolean' ? row.banned : undefined,
    banReason: row.banReason ?? undefined,
    banExpires: toIso(row.banExpires),
    roles: options.includeRoles ? summary.roles : undefined,
    fields: Object.keys(fields).length > 0 ? fields : undefined,
    kind: summary.kind,
    username: row.username ?? undefined,
    lastLoginMethod: row.lastLoginMethod ?? undefined,
    lastSignedInAt: summary.lastSignedInAt
      ? new Date(summary.lastSignedInAt).toISOString()
      : undefined,
    twoFactorEnabled: options.features.twoFactor
      ? summary.twoFactorEnabled
      : undefined,
    mustUseTwoFactor: options.features.twoFactor
      ? summary.mustUseTwoFactor
      : undefined,
    lockedUntil: summary.lockedUntil
      ? new Date(summary.lockedUntil).toISOString()
      : undefined,
    ownerId: row.machineOwnerId ?? undefined,
    ownerName: owner ? (owner.name ?? owner.email) : undefined,
  }
}

/** Whether the sign-in policy depends on who holds which role. */
export const policyReadsRoles = (policy: SignInPolicy): boolean =>
  typeof policy.twoFactor.required === 'object'
