import { pikkuFunc } from '#pikku/addon/function'
import { unlockAuthUserTwoFactor } from '@pikku/better-auth'
import { Success, UserRef } from '../lib/user.schemas.js'

export const unlockUserTwoFactor = pikkuFunc({
  title: 'Unlock Two-Step Sign-In',
  description:
    "Clears a user's two-step lockout and their failed-attempt count, so they can try their code again. Requires the twoFactor plugin.",
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:twoFactor'],
  input: UserRef,
  output: Success,
  func: async ({ auth }, { userId }) => {
    await unlockAuthUserTwoFactor(auth, userId)
    return { success: true }
  },
})
