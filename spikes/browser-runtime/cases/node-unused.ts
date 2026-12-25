import { readFileSync } from 'node:fs'
import { z } from 'zod'
import {
  defineComponent,
  defineSystem,
} from '../../../packages/core/src/primitive/index.js'
const out = defineComponent({ name: 'out', schema: z.string() })
export const fine = defineSystem({
  browserCompatible: true,
  requires: [],
  produces: [out],
  func: () => [],
})
export const serverOnly = defineSystem({
  requires: [],
  produces: [out],
  func: () => [{ out: readFileSync('x', 'utf8') }],
})
