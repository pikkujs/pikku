import { z } from 'zod'

export const Plain = z.object({ at: z.date() })
export const Nested = z.object({ stay: z.object({ ends: z.date() }) })
export const Coerced = z.object({ at: z.coerce.date() })
export const Strict = z.strictObject({ at: z.string() })
export const Loose = z.looseObject({ at: z.string() })
