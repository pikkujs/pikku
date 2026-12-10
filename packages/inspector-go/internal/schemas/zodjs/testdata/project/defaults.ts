import { z } from 'zod'

export const Defaulted = z.object({
  id: z.string(),
  retries: z.number().default(3),
})

const Count = z.number().default(3).meta({ id: 'Count' })

export const Nested = z.object({ nested: z.object({ count: Count }) })
