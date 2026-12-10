import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/function'

export const BookingInput = z.object({
  starts: z.coerce.date(),
  stay: z.object({ ends: z.coerce.date() }),
  requested: z.iso.datetime(),
  extras: z.object({ cots: z.number().default(1) }),
  guests: z.number().refine((n) => n % 2 === 0, 'guests must be even'),
})

export const BookingOutput = z.object({
  nights: z.number(),
  requested: z.string(),
  cots: z.number(),
})

export const book = pikkuSessionlessFunc({
  input: BookingInput,
  output: BookingOutput,
  func: async (_services, { starts, stay, requested, extras }) => ({
    cots: extras.cots,
    nights: (stay.ends.getTime() - starts.getTime()) / 86_400_000,
    requested,
  }),
})
