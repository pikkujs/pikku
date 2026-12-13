import { pikkuFunc } from '#pikku/addon/function'
import { BadRequestError } from '@pikku/core/errors'
import { pikkuState } from '@pikku/core/state'
import { SIGN_IN_POLICY_VARIABLE } from '@pikku/better-auth'

const ADMIN_PACKAGE = '@pikku/addon-admin'

/**
 * Whether writing `variableId` from this addon lands on the sign-in policy:
 * by its own name, or through a `variableOverrides` alias an admin instance
 * was wired with (the alias is applied below this function, in the services).
 */
const writesSignInPolicy = (variableId: string): boolean => {
  if (variableId === SIGN_IN_POLICY_VARIABLE) return true
  const instances = pikkuState(null, 'addons', 'packages')
  for (const config of instances?.values() ?? []) {
    if (
      config?.package === ADMIN_PACKAGE &&
      config.variableOverrides?.[variableId] === SIGN_IN_POLICY_VARIABLE
    ) {
      return true
    }
  }
  return false
}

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
    if (writesSignInPolicy(variableId)) {
      throw new BadRequestError(
        `${variableId === SIGN_IN_POLICY_VARIABLE ? variableId : `${variableId} (an alias of ${SIGN_IN_POLICY_VARIABLE})`} is set with setSignInPolicy, which validates it and needs admin:signin:manage`
      )
    }
    await variables.set(variableId, value)
    return { success: true }
  },
})
