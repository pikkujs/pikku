import { z } from 'zod'
import { pikkuScenarioStep } from '#pikku/scenario'

export const FarewellInput = z.object({ name: z.string() })

export const FarewellOutput = z.object({ text: z.string() })

/** Its zod schemas make a fresh `pikku all` import this file, and so the generated barrel, during inspection. */
export const saysFarewell = pikkuScenarioStep({
  name: 'saysFarewell',
  description: 'says farewell',
  input: FarewellInput,
  output: FarewellOutput,
  default: async (_services, { name }) => ({ text: `Bye ${name}` }),
})
