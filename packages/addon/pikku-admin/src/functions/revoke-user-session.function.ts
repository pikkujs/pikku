import { pikkuFunc } from '#pikku/addon/function'
import { revokeAuthUserSession } from '@pikku/better-auth'
import { RevokeUserSessionInput, Success } from '../lib/user.schemas.js'

export const revokeUserSession = pikkuFunc({
  title: 'Sign User Out of One Device',
  description:
    "Ends one of a user's sessions, leaving the others. The session must belong to the user.",
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:sessions'],
  input: RevokeUserSessionInput,
  output: Success,
  func: async ({ auth }, { userId, sessionId }) => {
    await revokeAuthUserSession(auth, { userId, sessionId })
    return { success: true }
  },
})
