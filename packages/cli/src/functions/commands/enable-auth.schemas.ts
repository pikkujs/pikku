import { z } from 'zod'

export const EnableAuthInput = z.object({
  providers: z.string().optional(),
})
