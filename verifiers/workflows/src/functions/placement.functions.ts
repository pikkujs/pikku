/**
 * Placement Functions
 * A check that becomes ready on the third call for a key
 */

import { pikkuSessionlessFunc } from '#pikku/function'

const READY_ON_CALL = 3
const calls = new Map<string, number>()

export const checkPlacement = pikkuSessionlessFunc<
  { key: string },
  { placed: boolean; hostId?: string }
>({
  title: 'Check Placement',
  func: async ({ logger }, data) => {
    const count = (calls.get(data.key) ?? 0) + 1
    calls.set(data.key, count)
    logger.info(`Checking placement for ${data.key}: call ${count}`)
    return count >= READY_ON_CALL
      ? { placed: true, hostId: `host-${data.key}` }
      : { placed: false }
  },
})
