import { pikkuFunc } from '#pikku/addon/function'
import { removeAuthTeamMember } from '@pikku/better-auth'
import { TeamMemberRef } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const removeTeamMember = pikkuFunc({
  title: 'Remove Team Member',
  description: 'Takes a person out of a team (they stay in the organization).',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: TeamMemberRef,
  output: Success,
  func: async ({ auth }, input) => (
    await removeAuthTeamMember(auth, input),
    { success: true }
  ),
})
