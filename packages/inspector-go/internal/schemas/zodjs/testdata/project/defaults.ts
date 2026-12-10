import { z } from 'zod'

export const Defaulted = z.object({
  id: z.string(),
  retries: z.number().default(3),
})
