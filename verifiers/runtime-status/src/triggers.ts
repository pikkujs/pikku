import { pikkuTriggerFunc, wireTriggerSource } from '#pikku/trigger'
import { wireTrigger } from '#pikku/trigger/pikku-trigger-types.gen.js'
import { pikkuSessionlessFunc } from '#pikku/function'

/** What each source was handed, so the runtime check can fire it. */
export const invokers: Record<string, (data: unknown) => void> = {}

const target = pikkuSessionlessFunc<unknown, void>({ func: async () => {} })

export const tickSource = pikkuTriggerFunc({
  func: async (_services, _input, { trigger }) => {
    invokers.ticker = trigger.invoke
    return () => {}
  },
})
wireTriggerSource({ name: 'ticker', func: tickSource })
wireTrigger({ name: 'ticker', description: 'Fires on demand.', func: target })

// A source whose function is not a named one: the trigger meta has no entry for
// it, so the runtime skips it and no listener ever reports for it.
wireTriggerSource({
  name: 'inline-ticker',
  func: {
    func: async () => () => {},
  },
})
wireTrigger({
  name: 'inline-ticker',
  description: 'Fires on demand.',
  func: target,
})

// Declared disabled: the trigger meta leaves it out.
wireTriggerSource({ name: 'paused', func: tickSource })
wireTrigger({
  name: 'paused',
  description: 'Never runs.',
  func: target,
  disabled: true,
})

export const brokenSource = pikkuTriggerFunc({
  func: async () => {
    throw new Error('cannot connect')
  },
})
wireTriggerSource({ name: 'broken', func: brokenSource })
wireTrigger({ name: 'broken', description: 'Never starts.', func: target })

export const fragileSource = pikkuTriggerFunc({
  func: async () => async () => {
    throw new Error('teardown refused')
  },
})
wireTriggerSource({ name: 'fragile', func: fragileSource })
wireTrigger({ name: 'fragile', description: 'Will not stop.', func: target })
