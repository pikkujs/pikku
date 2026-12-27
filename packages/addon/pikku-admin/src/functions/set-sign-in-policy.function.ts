import { NotImplementedError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import {
  SIGN_IN_POLICY_VARIABLE,
  validateSignInPolicy,
} from '@pikku/better-auth'
import { SetSignInPolicyInput, SignInPolicy } from '../lib/user.schemas.js'

export const setSignInPolicy = pikkuFunc({
  title: 'Set Sign-In Policy',
  description:
    'Sets who must use two-step sign-in (nobody, everyone, or people holding certain roles). Validated, then stored in the PIKKU_SIGN_IN_POLICY variable. Nobody is locked out by it: people it applies to are told at sign-in to set two-step up.',
  tags: ['admin:signin'],
  expose: true,
  scopes: ['admin:signin:manage'],
  input: SetSignInPolicyInput,
  output: SignInPolicy,
  func: async ({ variables }, { policy }) => {
    const valid = validateSignInPolicy(policy)
    try {
      await variables.set(SIGN_IN_POLICY_VARIABLE, JSON.stringify(valid))
    } catch (error: any) {
      if (
        /not allowed in scoped variables service/.test(error?.message ?? '')
      ) {
        throw new NotImplementedError(
          "This app's admin addon may not write variables, so the sign-in policy cannot be saved: wire the addon with globalVariables"
        )
      }
      throw error
    }
    return valid
  },
})
