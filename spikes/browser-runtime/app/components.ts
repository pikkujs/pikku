import { z } from 'zod'
import { defineComponent } from '../../../packages/core/src/primitive/index.js'

export const content = defineComponent({
  name: 'content',
  schema: z.string(),
})

export const classification = defineComponent({
  name: 'classification',
  schema: z.enum(['question', 'statement']),
})

export const confidence = defineComponent({
  name: 'confidence',
  schema: z.number().min(0).max(1),
})

export const priority = defineComponent({
  name: 'priority',
  schema: z.number().int(),
})
