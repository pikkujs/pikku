import { pikkuFunc } from '#pikku/addon/function'
import { setAuthMachineUserOwner } from '@pikku/better-auth'
import { SetMachineUserOwnerInput, Success } from '../lib/user.schemas.js'

export const setMachineUserOwner = pikkuFunc({
  title: 'Set Machine User Owner',
  description:
    'Hands a machine user to a different person. The owner must be a person, not another machine user.',
  tags: ['admin:users'],
  expose: true,
  scopes: ['admin:users:machine'],
  input: SetMachineUserOwnerInput,
  output: Success,
  func: async ({ auth }, { userId, ownerId }) => {
    await setAuthMachineUserOwner(auth, { userId, ownerId })
    return { success: true }
  },
})
