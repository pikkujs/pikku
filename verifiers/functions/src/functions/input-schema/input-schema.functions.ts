import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/function'

export const BookingInput = z.object({
  starts: z.date(),
  stay: z.object({ ends: z.date() }),
  requested: z.iso.datetime(),
  guests: z.number().refine((n) => n % 2 === 0, 'guests must be even'),
})

export const BookingOutput = z.object({
  nights: z.number(),
  requested: z.string(),
})

export const book = pikkuSessionlessFunc({
  input: BookingInput,
  output: BookingOutput,
  func: async (_services, { starts, stay, requested }) => ({
    nights: (stay.ends.getTime() - starts.getTime()) / 86_400_000,
    requested,
  }),
})
