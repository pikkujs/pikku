import { z } from 'zod'

export const PaymentReceived = z.object({
  id: z.string(),
  amount: z.number(),
})

export const PaymentRefunded = z.object({
  id: z.string(),
  reason: z.string(),
})

export const Tick = z.object({ at: z.number() })

export const TickInput = z.object({ everyMs: z.number() })
