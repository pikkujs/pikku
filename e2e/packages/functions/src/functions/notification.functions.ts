import { pikkuSessionlessFunc } from '#pikku/function'

export const notifyShopper = pikkuSessionlessFunc<
  { orderId: string; recipient?: string },
  { messageId: string | null }
>({
  expose: true,
  func: async ({ messaging }, { orderId, recipient }) => {
    const result = await messaging?.email?.send({
      to: recipient ?? 'shopper@virtualuser.local',
      subject: `Order ${orderId} update`,
      text: 'Your order has shipped.',
    })
    return { messageId: result?.messageId ?? null }
  },
})
