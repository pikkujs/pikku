import { NotImplementedError } from '@pikku/core/errors'
import type { TriggerSourceStore } from '@pikku/core/services'

export const requireTriggerSourceStore = (
  store: TriggerSourceStore | undefined
): TriggerSourceStore => {
  if (!store) {
    throw new NotImplementedError('No triggerSourceStore is configured')
  }
  return store
}
