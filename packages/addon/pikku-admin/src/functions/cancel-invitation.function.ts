import { pikkuFunc } from '#pikku/addon/function'
import { cancelAuthInvitation } from '@pikku/better-auth'
import { InvitationRef } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const cancelInvitation = pikkuFunc({
  title: 'Cancel Invitation',
  description: 'Cancels a waiting invitation.',
  tags: ['admin:orgs'],
  expose: true,
  scopes: ['admin:orgs:manage'],
  input: InvitationRef,
  output: Success,
  func: async ({ auth }, input) => (
    await cancelAuthInvitation(auth, input.invitationId),
    { success: true }
  ),
})
