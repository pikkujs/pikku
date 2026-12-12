import { pikkuFunc } from '#pikku/addon/function'
import { setAuthOrganizationMemberLimit } from '@pikku/better-auth'
import { SetMemberLimitInput } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const setOrganizationMemberLimit = pikkuFunc({
  title: 'Set Organization Member Limit',
  description:
    "Sets how many members one organization can have (kept in its metadata), or clears it with null so the app default applies. Enforced when the app wires organizationMemberLimit() as the plugin's membershipLimit.",
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: SetMemberLimitInput,
  output: Success,
  func: async ({ auth }, input) => (
    await setAuthOrganizationMemberLimit(auth, input),
    { success: true }
  ),
})
