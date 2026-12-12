import { pikkuFunc } from '#pikku/addon/function'
import { setAuthOrganizationMemberRole } from '@pikku/better-auth'
import { SetMemberRoleInput } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const setOrganizationMemberRole = pikkuFunc({
  title: 'Set Organization Member Role',
  description:
    "Changes a member's role in an organization. The last owner cannot be demoted.",
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: SetMemberRoleInput,
  output: Success,
  func: async ({ auth }, input) => (
    await setAuthOrganizationMemberRole(auth, input),
    { success: true }
  ),
})
