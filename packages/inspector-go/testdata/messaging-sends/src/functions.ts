import { pikkuFunc } from './core.js'
import { slack } from './slack.messaging.js'

export const around = pikkuFunc<void, void>({
  func: async () => slack.send('hello'),
})

export const service = pikkuFunc<void, void>({
  func: async ({ messaging }) => messaging.slack.send('hello'),
})

export const alike = pikkuFunc<void, void>({
  func: async ({ slack }) => slack.send('hello'),
})
