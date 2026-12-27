import { z } from 'zod'
import { pikkuFunc } from '#pikku/addon/function'
import { bindAuthOAuthServiceAccount } from '@pikku/better-auth'
import { Success } from '../lib/user.schemas.js'

export const BindOAuthServiceAccountInput = z.object({
  clientId: z.string().min(1),
  serviceAccount: z.string().min(1).nullable(),
})

export const bindOAuthServiceAccount = pikkuFunc({
  title: 'Bind OAuth Service Account',
  description:
    'Authorise a client to act as a declared service account in this stage. Pass null to revoke the binding.',
  tags: ['admin:apps'],
  expose: true,
  scopes: ['admin:apps:manage', 'admin:scopes:manage'],
  input: BindOAuthServiceAccountInput,
  output: Success,
  func: async ({ auth, scopeService }, input) => {
    await bindAuthOAuthServiceAccount(auth, scopeService, input)
    return { success: true }
  },
})
