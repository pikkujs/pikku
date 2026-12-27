import { z } from 'zod'

type Filter = { name?: string } | { and: Filter[] } | { not: Filter }

const Filter: z.ZodType<Filter> = z
  .union([
    z.strictObject({ name: z.string().optional() }),
    z.strictObject({
      get and() {
        return z.array(Filter).min(1)
      },
    }),
    z.strictObject({
      get not() {
        return Filter
      },
    }),
  ])
  .meta({ id: 'TreeFilter' })

export const Query = z.strictObject({ filter: Filter.optional() })
