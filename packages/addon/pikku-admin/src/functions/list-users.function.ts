import { pikkuFunc } from '#pikku/addon/function'
import { verifyScopes } from '@pikku/core/scope'
import {
  isPerson,
  SYNTHETIC_EMAIL_SUFFIX,
  SYNTHETIC_MARKERS,
} from '../lib/is-person.js'
import { ListUsersInput, ListUsersOutput } from '../lib/user.schemas.js'
import {
  computeCounts,
  DIRECTORY_CEILING,
  detectFeatures,
  matchesFilter,
  matchesSearch,
  policyReadsRoles,
  ownerNames,
  readSignInPolicy,
  returnedAdditionalFields,
  safeFindMany,
  summarize,
  toUserRow,
} from '../lib/people.js'

/** Rows read per marker when gathering synthetic ids. */
const SYNTHETIC_CEILING = 1000

/**
 * The ids that are not people, so the query itself can exclude them.
 *
 * They are gathered by id rather than excluded with `virtualUser != true`, because
 * both marker columns are declared `required: false`: a host whose migration
 * left them nullable stores NULL for every ordinary user, and `column != true`
 * is NULL for a NULL column — not true, so SQL drops the row and the directory
 * comes back empty. A primary key is never NULL, so `id NOT IN (...)` is safe
 * on any schema.
 */
const syntheticIds = async (ctx: any): Promise<string[]> => {
  // Only ids read from the table go in, never a literal one: a host whose ids are
  // `uuid` or `serial` columns refuses to compare them with anything else. The
  // platform principal is found by its `.internal` address below, whatever its id.
  const ids = new Set<string>()
  const declared = ctx.tables?.user?.fields ?? {}

  for (const marker of SYNTHETIC_MARKERS) {
    if (!(marker in declared)) {
      continue
    }
    const rows = (await ctx.adapter.findMany({
      model: 'user',
      where: [{ field: marker, operator: 'eq', value: true }],
      select: ['id'],
      limit: SYNTHETIC_CEILING,
    })) as Array<{ id: string }>
    for (const row of rows) {
      ids.add(row.id)
    }
  }

  const internal = (await ctx.adapter.findMany({
    model: 'user',
    where: [
      { field: 'email', operator: 'ends_with', value: SYNTHETIC_EMAIL_SUFFIX },
    ],
    select: ['id'],
    limit: SYNTHETIC_CEILING,
  })) as Array<{ id: string }>
  for (const row of internal) {
    ids.add(row.id)
  }

  return [...ids]
}

export const listUsers = pikkuFunc({
  title: 'List Users',
  description:
    'Lists and searches the user directory, read through the auth adapter so it works on any database better-auth supports. Newest first, paged with `limit` and `offset`. Each user says what kind of account it is, when it last signed in and its two-step state; `filter` narrows the directory, `includeCounts` adds the directory-wide totals, and `features` says which better-auth plugins the app has.',
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:list'],
  input: ListUsersInput,
  output: ListUsersOutput,
  func: async (
    { auth, scopeService, variables },
    { search, limit, offset, includeRoles, filter, includeCounts },
    { session }
  ) => {
    const noFeatures = { ...detectFeatures({}), scopes: Boolean(scopeService) }
    if (!auth) {
      return { users: [], total: 0, features: noFeatures }
    }

    // Checked here rather than declared on the function, so that asking for the
    // directory alone does not require a scope only the roles need.
    if (includeRoles || filter?.role) {
      verifyScopes(['admin:scopes:read'], session)
    }

    const ctx = await (await auth()).$context
    const features = detectFeatures(ctx)
    const featuresOut = { ...features, scopes: Boolean(scopeService) }
    const policy = await readSignInPolicy(variables)
    const now = Date.now()
    const excluded = await syntheticIds(ctx)
    // `NOT IN ()` is a syntax error on Postgres.
    const where: any[] = excluded.length
      ? [{ field: 'id', operator: 'not_in', value: excluded }]
      : []
    const additionalFields = returnedAdditionalFields(ctx)
    const pageLimit = limit ?? 200
    const pageOffset = offset ?? 0
    const activeFilter = filter && Object.values(filter).some(Boolean)
    const present = (rows: any[]) =>
      summarize(
        ctx,
        rows.filter(isPerson),
        {
          features,
          policy,
          scopeService,
          needRoles: Boolean(
            includeRoles ||
            includeCounts ||
            filter?.role ||
            policyReadsRoles(policy)
          ),
        },
        now
      )

    const render = async (summaries: Awaited<ReturnType<typeof present>>) => {
      const owners = await ownerNames(ctx, summaries)
      return summaries.map((summary) =>
        toUserRow(summary, {
          additionalFields,
          owners,
          includeRoles: Boolean(includeRoles && scopeService),
          features,
        })
      )
    }

    // Searching, filtering and counting look across tables (sessions, two-step
    // rows, roles, memberships), so they read the directory once and decide in
    // memory. A plain page stays a paged query.
    if (!search && !activeFilter && !includeCounts) {
      const [rows, total] = await Promise.all([
        ctx.adapter.findMany({
          model: 'user',
          where,
          limit: pageLimit,
          offset: pageOffset,
          // Paging over an unordered result means nothing: without a stable sort
          // the second page is drawn from a different arrangement than the first.
          sortBy: { field: 'createdAt', direction: 'desc' },
        }) as Promise<any[]>,
        ctx.adapter.count({ model: 'user', where }),
      ])
      return {
        users: await render(await present(rows)),
        total,
        features: featuresOut,
      }
    }

    // A floor under the query: a host with more than SYNTHETIC_CEILING marked
    // rows loses a page slot to one the gather missed, rather than showing a
    // service principal in a people-picker.
    const everyone = (await ctx.adapter.findMany({
      model: 'user',
      where,
      limit: DIRECTORY_CEILING,
      sortBy: { field: 'createdAt', direction: 'desc' },
    })) as any[]
    const summaries = await present(everyone)

    let memberIds: Set<string> | undefined
    if (filter?.organizationId) {
      const members = await safeFindMany(ctx, {
        model: 'member',
        where: [{ field: 'organizationId', value: filter.organizationId }],
        limit: DIRECTORY_CEILING,
      })
      memberIds = new Set(members.map((member) => member.userId))
    }

    const matching = summaries.filter(
      (summary) =>
        (!search || matchesSearch(summary.row, search)) &&
        (!memberIds || memberIds.has(summary.row.id)) &&
        matchesFilter(summary, filter ?? {}, now)
    )

    return {
      users: await render(matching.slice(pageOffset, pageOffset + pageLimit)),
      total: matching.length,
      counts: includeCounts
        ? computeCounts(summaries, features, now)
        : undefined,
      features: featuresOut,
    }
  },
})
