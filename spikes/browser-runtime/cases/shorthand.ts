import { z } from 'zod'
import {
  defineComponent,
  defineSystem,
} from '../../../packages/core/src/primitive/index.js'
const schema = z.number()
export const score = defineComponent({ name: 'score', schema })
export const zero = defineSystem({
  browserCompatible: true,
  requires: [],
  produces: [score],
  func: () => [],
})
