import { intersectScopes } from '@pikku/core/scope'
import type { ScopeService } from '@pikku/core/services'
import type { BetterAuthInstance } from './define-auth.js'
import { BadRequestError, NotFoundError } from '@pikku/core/errors'

const lookup = async (
  auth: BetterAuthInstance,
  account: string | { userId: string }
) => {
  const ctx = await auth.$context
  if (
    (typeof account === 'string' && !account) ||
    !ctx?.tables?.user?.fields?.serviceAccountName
  ) {
    throw new BadRequestError(
      'Enable service accounts on pikkuMachineUser and migrate this stage'
    )
  }
  const user = await ctx.adapter.findOne({
    model: 'user',
    where: [
      typeof account === 'string'
        ? { field: 'serviceAccountName', value: account }
        : { field: 'id', value: account.userId },
    ],
  })
  const name = typeof account === 'string' ? account : user?.serviceAccountName
  if (
    name &&
    user &&
    (user.machineUser !== true ||
      user.machineOwnerId != null ||
      user.serviceAccountName !== name ||
      user.banned)
  ) {
    throw new BadRequestError(`Inactive service account '${name}'`)
  }
  return { ctx, user }
}

function declaredPolicy(policy?: string | null): {
  roles: string[]
  schedules: string[]
  apiKeys: boolean
  oauth: boolean
} {
  if (policy == null)
    return { roles: [], schedules: [], apiKeys: false, oauth: false }
  const parsed = JSON.parse(policy)
  for (const list of [parsed?.roles, parsed?.schedules]) {
    if (
      !Array.isArray(list) ||
      !list.every((value) => typeof value === 'string')
    )
      throw new BadRequestError('Invalid service account policy')
  }
  return {
    roles: parsed.roles,
    schedules: parsed.schedules,
    apiKeys: parsed.apiKeys === true,
    oauth: parsed.oauth === true,
  }
}

export const resolveServiceAccount = async (
  auth: BetterAuthInstance,
  name: string,
  scopeService?: ScopeService,
  compiledRoles?: readonly string[]
) => {
  const { user } = await lookup(auth, name)
  return activeAccount(user, name, scopeService, compiledRoles)
}

async function activeAccount(
  user: Awaited<ReturnType<typeof lookup>>['user'],
  name: string,
  scopeService?: ScopeService,
  compiledRoles?: readonly string[]
) {
  const policy = declaredPolicy(user?.serviceAccountPolicy)
  if (!user?.id || !policy.roles.length)
    throw new NotFoundError(`Unprovisioned service account '${name}'`)
  if (!scopeService)
    throw new BadRequestError('Service accounts require a scope service')
  const [roles, assigned, grants] = await Promise.all([
    scopeService.listRoles(),
    scopeService.listUserRoles(user.id),
    scopeService.resolveScopes(user.id),
  ])
  const active = roles.filter(
    (role) =>
      role.system &&
      role.declared !== false &&
      policy.roles.includes(role.name) &&
      assigned.includes(role.name) &&
      (!compiledRoles || compiledRoles.includes(role.name))
  )
  const ceiling = active.flatMap((role) => role.scopes)
  return {
    ...policy,
    name,
    userId: user.id as string,
    roles: active.map((role) => role.name),
    scopes: intersectScopes(grants, ceiling),
  }
}

export async function credentialAccount(
  auth: BetterAuthInstance,
  scopeService: ScopeService | undefined,
  userId: string,
  compiledRoles?: readonly string[]
) {
  const ctx = await auth.$context
  if (!ctx?.tables?.user?.fields?.serviceAccountName) return
  const { user } = await lookup(auth, { userId })
  if (!user?.serviceAccountName) return
  const account = await activeAccount(
    user,
    user.serviceAccountName,
    scopeService,
    compiledRoles
  )
  if (account.userId !== userId || !account.roles.length)
    throw new BadRequestError('Inactive service account')
  return account
}

/** Apply reviewed bindings to a stage. Never call this when resolving a scheduled run. */
export async function provisionServiceAccounts(
  auth: BetterAuthInstance,
  scopeService: ScopeService,
  definitions: readonly {
    name: string
    roles: readonly string[]
    schedules: readonly string[]
    apiKeys?: boolean
    oauth?: boolean
  }[]
): Promise<void> {
  const roles = new Set(
    (await scopeService.listRoles())
      .filter((r) => r.system && r.declared !== false)
      .map((r) => r.name)
  )
  const names = new Set<string>()
  for (const { name, roles: assigned } of definitions) {
    if (
      !name.trim() ||
      names.has(name) ||
      !assigned.length ||
      assigned.some((role) => !roles.has(role))
    ) {
      throw new BadRequestError(`Invalid service account declaration '${name}'`)
    }
    names.add(name)
  }
  const context = await auth.$context
  if (!context?.tables?.user?.fields?.serviceAccountPolicy) {
    throw new BadRequestError(
      'Migrate the service account policy before provisioning'
    )
  }
  const changes = [...definitions]
  for (let offset = 0; ; offset += 100) {
    const users = await context.adapter.findMany({
      model: 'user',
      where: [{ field: 'machineUser', value: true }],
      sortBy: { field: 'id', direction: 'asc' },
      limit: 100,
      offset,
    })
    for (const user of users) {
      if (
        user.serviceAccountName &&
        !names.has(user.serviceAccountName) &&
        declaredPolicy(user.serviceAccountPolicy).roles.length
      ) {
        changes.push({
          name: user.serviceAccountName,
          roles: [],
          schedules: [],
        })
      }
    }
    if (users.length < 100) break
  }
  for (const { name, roles: assigned, schedules, apiKeys, oauth } of changes) {
    const { ctx, user } = await lookup(auth, name)
    const account =
      user ??
      (await ctx.internalAdapter.createUser({
        name,
        email: `${crypto.randomUUID()}@machine.invalid`,
        emailVerified: true,
        machineUser: true,
        serviceAccountName: name,
      }))
    if (!account?.id)
      throw new Error(`Could not provision service account '${name}'`)
    const previous = new Set(declaredPolicy(user?.serviceAccountPolicy).roles)
    const current = new Set(await scopeService.listUserRoles(account.id))
    for (const role of current) {
      if (!assigned.includes(role))
        await scopeService.removeUserFromRole(account.id, role)
    }
    for (const role of assigned) {
      if (!previous.has(role) && !current.has(role))
        await scopeService.addUserToRole(account.id, role)
    }
    const policy = JSON.stringify({
      roles: [...assigned].sort(),
      schedules: [...schedules].sort(),
      apiKeys: apiKeys === true,
      oauth: oauth === true,
    })
    if (user?.serviceAccountPolicy !== policy) {
      await ctx.adapter.update({
        model: 'user',
        where: [{ field: 'id', value: account.id }],
        update: { serviceAccountPolicy: policy },
      })
    }
  }
}
