/**
 * Flaky Charge Functions
 * A charge that is declined for ids starting with 'bad'
 */

import { pikkuSessionlessFunc } from '#pikku/function'

export const flakyCharge = pikkuSessionlessFunc<
  { id: string },
  { id: string; status: string }
>({
  title: 'Flaky Charge',
  func: async ({ logger }, data) => {
    if (data.id.startsWith('bad')) {
      throw new Error(`declined: ${data.id}`)
    }
    logger.info(`Charged ${data.id}`)
    return { id: data.id, status: 'charged' }
  },
})
