import { pikkuFunc } from '#pikku/addon/function'
import { setAuthOAuthClientOwner } from '@pikku/better-auth'
import { SetClientOwnerInput } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const setOAuthClientOwner = pikkuFunc({
  title: 'Set OAuth App Owner',
  description:
    'Hands an app to a different person, who can then rotate its secret.',
  tags: ['admin:apps'],
  expose: true,
  scopes: ['admin:apps:manage'],
  input: SetClientOwnerInput,
  output: Success,
  func: async ({ auth }, input) => (
    await setAuthOAuthClientOwner(auth, input),
    { success: true }
  ),
})
