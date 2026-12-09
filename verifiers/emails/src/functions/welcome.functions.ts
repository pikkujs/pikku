import { pikkuSessionlessFunc } from '#pikku/function'

export const sendWelcome = pikkuSessionlessFunc<
  { email: string; name: string },
  void
>({
  func: async ({ emailService }, { email, name }) => {
    await emailService.send({
      to: email,
      template: {
        name: 'welcome',
        data: { name, appUrl: 'https://example.invalid/app' },
      },
    })
  },
})
