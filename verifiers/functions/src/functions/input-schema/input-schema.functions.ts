import { z } from 'zod'
import { pikkuSessionlessFunc } from '#pikku/function'

// Runs on every call, not once when the schema is read.
let references = 0

export const BookingInput = z.strictObject({
  starts: z.coerce.date(),
  stay: z.strictObject({ ends: z.coerce.date() }),
  requested: z.iso.datetime(),
  extras: z.strictObject({ cots: z.number().default(1) }),
  reference: z.string().default(() => `ref-${++references}`),
  guests: z.number().refine((n) => n % 2 === 0, 'guests must be even'),
})

export const BookingOutput = z.object({
  nights: z.number(),
  requested: z.string(),
  cots: z.number(),
  reference: z.string(),
})

export const book = pikkuSessionlessFunc({
  input: BookingInput,
  output: BookingOutput,
  func: async (_services, { starts, stay, requested, extras, reference }) => ({
    cots: extras.cots,
    nights: (stay.ends.getTime() - starts.getTime()) / 86_400_000,
    requested,
    reference,
  }),
})

// A query string carries text: the schema says which of it is a number.
export const CountInput = z.strictObject({
  n: z.coerce.number(),
  plain: z.number().optional(),
})

export const CountOutput = z.object({ doubled: z.number() })

export const count = pikkuSessionlessFunc({
  input: CountInput,
  output: CountOutput,
  func: async (_services, { n }) => ({ doubled: n * 2 }),
})
