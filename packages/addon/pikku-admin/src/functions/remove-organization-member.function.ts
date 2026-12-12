import { pikkuFunc } from '#pikku/addon/function'
import { removeAuthOrganizationMember } from '@pikku/better-auth'
import { OrganizationMemberRef } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const removeOrganizationMember = pikkuFunc({
  title: 'Remove Organization Member',
  description:
    'Takes a person out of an organization and its teams. The last owner cannot be removed.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: OrganizationMemberRef,
  output: Success,
  func: async ({ auth }, input) => (
    await removeAuthOrganizationMember(auth, input),
    { success: true }
  ),
})
