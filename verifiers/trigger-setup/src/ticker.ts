import { pikkuTriggerFunc, wireTriggerSource } from '#pikku/trigger'
import { wireTrigger } from '#pikku/trigger/pikku-trigger-types.gen.js'
import { pikkuSessionlessFunc } from '#pikku/function'
import { TickInput, Tick } from './schemas.js'

export const tickSource = pikkuTriggerFunc({
  input: TickInput,
  output: Tick,
  func: async (_services, _data, { trigger }) => {
    const interval = setInterval(() => trigger.invoke({ at: Date.now() }), 1000)
    return () => clearInterval(interval)
  },
})

wireTriggerSource({
  name: 'ticker',
  func: tickSource,
  input: { everyMs: 1000 },
})

wireTrigger({
  name: 'ticker',
  title: 'Tick',
  description: 'Fires every second.',
  func: pikkuSessionlessFunc<{ at: number }, void>({ func: async () => {} }),
})
