import type { ScopeService } from '@pikku/core/services'
import type { BetterAuthInstance } from './define-auth.js'
import { BadRequestError, NotFoundError } from '@pikku/core/errors'

const lookup = async (auth: BetterAuthInstance, name: string) => {
  const ctx = await auth.$context
  if (!name || !ctx?.tables?.user?.fields?.serviceAccountName) {
    throw new BadRequestError(
      'Enable service accounts on pikkuMachineUser and migrate this stage'
    )
  }
  const user = await ctx.adapter.findOne({
    model: 'user',
    where: [{ field: 'serviceAccountName', value: name }],
  })
  if (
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

export const resolveServiceAccount = async (
  auth: BetterAuthInstance,
  name: string
): Promise<string> => {
  const { user } = await lookup(auth, name)
  if (!user?.id)
    throw new NotFoundError(`Unprovisioned service account '${name}'`)
  return user.id
}

/** Apply reviewed bindings to a stage. Never call this when resolving a scheduled run. */
export async function provisionServiceAccounts(
  auth: BetterAuthInstance,
  scopeService: ScopeService,
  definitions: readonly { name: string; roles: readonly string[] }[]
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
  for (const { name, roles: assigned } of definitions) {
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
    const current = new Set(await scopeService.listUserRoles(account.id))
    for (const role of current) {
      if (!assigned.includes(role))
        await scopeService.removeUserFromRole(account.id, role)
    }
    for (const role of assigned) {
      if (!current.has(role)) await scopeService.addUserToRole(account.id, role)
    }
  }
}
