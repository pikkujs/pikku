import { pikkuFunc } from '#pikku/addon/function'
import { addAuthOrganizationMember } from '@pikku/better-auth'
import { SetMemberRoleInput } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const addOrganizationMember = pikkuFunc({
  title: 'Add Organization Member',
  description:
    'Adds a person straight to an organization with a role, without an invitation. The same role and member-limit checks as an invitation; someone already in it is refused (409).',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: SetMemberRoleInput,
  output: Success,
  func: async ({ auth }, input) => (
    await addAuthOrganizationMember(auth, input),
    { success: true }
  ),
})
