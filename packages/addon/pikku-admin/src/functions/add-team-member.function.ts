import { pikkuFunc } from '#pikku/addon/function'
import { addAuthTeamMember } from '@pikku/better-auth'
import { TeamMemberRef } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const addTeamMember = pikkuFunc({
  title: 'Add Team Member',
  description:
    "Adds an organization member to a team. Refused, with a clear message, for someone who is not a member of the team's organization.",
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: TeamMemberRef,
  output: Success,
  func: async ({ auth }, input) => (
    await addAuthTeamMember(auth, input),
    { success: true }
  ),
})
