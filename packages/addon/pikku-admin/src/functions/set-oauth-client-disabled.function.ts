import { pikkuFunc } from '#pikku/addon/function'
import { setAuthOAuthClientDisabled } from '@pikku/better-auth'
import { SetClientDisabledInput } from '../lib/org.schemas.js'
import { Success } from '../lib/user.schemas.js'

export const setOAuthClientDisabled = pikkuFunc({
  title: 'Disable OAuth App',
  description:
    'Disables or re-enables an app. A disabled app is refused at the token endpoint.',
  tags: ['admin:apps'],
  expose: true,
  scopes: ['admin:apps:manage'],
  input: SetClientDisabledInput,
  output: Success,
  func: async ({ auth }, input) => (
    await setAuthOAuthClientDisabled(auth, input),
    { success: true }
  ),
})
