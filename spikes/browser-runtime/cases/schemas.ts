import { z } from 'zod'
export const Id = z.string().min(1)
export const Score = z.object({ id: Id, value: z.number() })
