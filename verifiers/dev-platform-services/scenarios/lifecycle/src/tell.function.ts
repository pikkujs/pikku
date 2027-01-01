import { pikkuSessionlessFunc } from '#pikku/function'

export const tellEverybody = pikkuSessionlessFunc<void, string>({
  expose: true,
  auth: false,
  func: async ({ messaging }) => {
    const chat = await messaging.chat.send({ to: 'C1', text: 'chat' })
    const email = await messaging.email!.send({
      to: 'a@example.com',
      subject: 'Hi',
      text: 'email',
    })
    return `${chat.reference} ${email.messageId}`
  },
})
