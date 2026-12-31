import { pikkuFunc } from '#pikku/addon/function'
import { resendAuthInvitation } from '@pikku/better-auth'
import { InvitationRef, ResendInvitationOutput } from '../lib/org.schemas.js'

export const resendInvitation = pikkuFunc({
  title: 'Resend Invitation',
  description: 'Sends a waiting invitation again with a fresh expiry.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: InvitationRef,
  output: ResendInvitationOutput,
  func: async ({ auth }, input) => ({
    success: true,
    ...(await resendAuthInvitation(auth, input.invitationId)),
  }),
})
