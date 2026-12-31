import { z } from 'zod'

export const GreetInput = z.object({ name: z.string() })
export const GreetOutput = z.object({ message: z.string() })
export const WaveInput = z.object({})
export const WaveOutput = z.object({ waved: z.boolean() })
export const GreeterToken = z.string()
