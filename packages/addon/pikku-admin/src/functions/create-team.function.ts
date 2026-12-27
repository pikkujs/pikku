import { pikkuFunc } from '#pikku/addon/function'
import { createAuthTeam } from '@pikku/better-auth'
import { CreateTeamInput, CreateTeamOutput } from '../lib/org.schemas.js'

export const createTeam = pikkuFunc({
  title: 'Create Team',
  description:
    'Creates a team in an organization. Requires teams to be on for the organization plugin.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: CreateTeamInput,
  output: CreateTeamOutput,
  func: async ({ auth }, input) => ({
    teamId: await createAuthTeam(auth, input),
  }),
})
