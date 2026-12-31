import { pikkuSessionlessFunc } from '#pikku/function'
import { renderEmail } from '@pikku/verifiers-emails-package'

export const sendWelcome = pikkuSessionlessFunc<
  { email: string; name: string },
  void
>({
  func: async ({ messaging }, { email, name }) => {
    await messaging.email.send({
      to: email,
      ...renderEmail({
        name: 'welcome',
        data: { name, appUrl: 'https://example.invalid/app' },
      }),
    })
  },
})
