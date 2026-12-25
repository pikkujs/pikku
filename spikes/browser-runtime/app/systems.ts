import { defineSystem } from '../../../packages/core/src/primitive/index.js'
import { classification, confidence, content, priority } from './components.js'

// Declared out of dependency order on purpose: the schedule must sort them.
export const prioritise = defineSystem({
  browserCompatible: true,
  requires: [classification, confidence],
  produces: [priority],
  func: (batch: { classification: string; confidence: number }[]) =>
    batch.map((e) => ({
      priority:
        e.classification === 'question' ? Math.round(e.confidence * 10) : 0,
    })),
})

export const classify = defineSystem({
  browserCompatible: true,
  requires: [content],
  produces: [classification, confidence],
  func: (batch: { content: string }[]) =>
    batch.map((e) => {
      const question = e.content.endsWith('?')
      return {
        classification: question ? 'question' : 'statement',
        confidence: question ? 0.9 : 0.6,
      }
    }),
})
