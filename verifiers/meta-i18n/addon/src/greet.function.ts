import { pikkuSessionlessFunc } from '#pikku/addon/function/index.js'
import {
  GreetInput,
  GreetOutput,
  WaveInput,
  WaveOutput,
} from './greet.schemas.js'

export const greet = pikkuSessionlessFunc({
  title: 'Greet someone',
  description: 'Says hello to {name}',
  input: GreetInput,
  output: GreetOutput,
  func: async (_services, { name }) => ({ message: `Hello ${name}` }),
})

export const wave = pikkuSessionlessFunc({
  title: 'Wave',
  description: 'Waves at everyone',
  input: WaveInput,
  output: WaveOutput,
  func: async () => ({ waved: true }),
})
