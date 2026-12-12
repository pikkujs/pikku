import { pikkuFunc } from '#pikku/addon/function'
import { deleteAuthTeam } from '@pikku/better-auth'
import { GetTeamInput } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const deleteTeam = pikkuFunc({
  title: 'Delete Team',
  description:
    'Deletes a team and its memberships. The people stay in the organization.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: GetTeamInput,
  output: Success,
  func: async ({ auth }, input) => (
    await deleteAuthTeam(auth, input.teamId),
    { success: true }
  ),
})
