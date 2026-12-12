import { pikkuFunc } from '#pikku/addon/function'
import { deleteAuthOrganization } from '@pikku/better-auth'
import { GetOrganizationInput } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const deleteOrganization = pikkuFunc({
  title: 'Delete Organization',
  description:
    'Deletes an organization with its members, teams, team memberships and invitations. The people themselves stay.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: GetOrganizationInput,
  output: Success,
  func: async ({ auth }, input) => (
    await deleteAuthOrganization(auth, input.organizationId),
    { success: true }
  ),
})
