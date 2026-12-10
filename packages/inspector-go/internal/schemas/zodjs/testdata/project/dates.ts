import { z } from 'zod'

export const Plain = z.object({ at: z.date() })
export const Nested = z.object({ stay: z.object({ ends: z.date() }) })
export const Coerced = z.object({ at: z.coerce.date() })
