import { pikkuFunc } from '#pikku/addon/function'
import { inviteToAuthOrganization } from '@pikku/better-auth'
import {
  InviteToOrganizationInput,
  InviteToOrganizationOutput,
} from '../lib/org.schemas.js'

export const inviteToOrganization = pikkuFunc({
  title: 'Invite to Organization',
  description:
    "Invites an email address to an organization, optionally into a team, and sends the plugin's invitation email when one is configured. Refused when the organization is full, the person is already in it, or an invitation is already waiting.",
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: InviteToOrganizationInput,
  output: InviteToOrganizationOutput,
  func: async ({ auth }, input) => await inviteToAuthOrganization(auth, input),
})
