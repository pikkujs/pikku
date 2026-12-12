import { pikkuFunc } from '#pikku/addon/function'
import { BadRequestError } from '@pikku/core/errors'
import { SIGN_IN_POLICY_VARIABLE } from '@pikku/better-auth'

export const variableSet = pikkuFunc<
  { variableId: string; value: unknown },
  { success: boolean }
>({
  title: 'Set Variable',
  description: 'Sets the value of a variable.',
  tags: ['admin:variables'],
  expose: true,
  scopes: ['admin:variables:write'],
  func: async ({ variables }, { variableId, value }) => {
    // The sign-in policy has its own scope and validation: setSignInPolicy.
    if (variableId === SIGN_IN_POLICY_VARIABLE) {
      throw new BadRequestError(
        `${SIGN_IN_POLICY_VARIABLE} is set with setSignInPolicy, which validates it and needs admin:signin:manage`
      )
    }
    await variables.set(variableId, value)
    return { success: true }
  },
})
