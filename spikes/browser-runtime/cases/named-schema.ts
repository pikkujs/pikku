import { z } from 'zod'
import {
  defineComponent,
  defineSystem,
} from '../../../packages/core/src/primitive/index.js'
const Score = z.number().min(0)
export const score = defineComponent({ name: 'score', schema: Score })
export const zero = defineSystem({
  browserCompatible: true,
  requires: [],
  produces: [score],
  func: () => [],
})
