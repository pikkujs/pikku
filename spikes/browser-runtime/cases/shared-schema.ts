import {
  defineComponent,
  defineSystem,
} from '../../../packages/core/src/primitive/index.js'
import { Score } from './schemas.js'
export const score = defineComponent({ name: 'score', schema: Score })
export const zero = defineSystem({
  browserCompatible: true,
  requires: [],
  produces: [score],
  func: () => [],
})
