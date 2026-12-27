import { pikkuFunc } from '#pikku/addon/function'
import { resetAuthUserTwoFactor } from '@pikku/better-auth'
import { Success, UserRef } from '../lib/user.schemas.js'

export const resetUserTwoFactor = pikkuFunc({
  title: 'Reset Two-Step Sign-In',
  description:
    "Removes a user's two-step setup (secret, backup codes and any lockout) and turns it off, so they set it up again. Requires the twoFactor plugin.",
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:twoFactor'],
  input: UserRef,
  output: Success,
  func: async ({ auth }, { userId }) => {
    await resetAuthUserTwoFactor(auth, userId)
    return { success: true }
  },
})
