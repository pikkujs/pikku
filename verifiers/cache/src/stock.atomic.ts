import { pikkuAtomicFunc } from '@pikku/core/services'
import { z } from 'zod'

// @snippet start reserveStock
export const reserveStock = pikkuAtomicFunc({
  name: 'Reserve stock',
  description: 'Reserve units only when the entire order fits.',
  input: z.object({ sku: z.string(), units: z.int().positive() }),
  output: z.object({ accepted: z.boolean(), remaining: z.int() }),
  func: async (store, { sku, units }) => {
    const available = await store.get('stock', sku)
    if (available < units) return { accepted: false, remaining: available }

    await store.decrement('stock', sku, units)
    return { accepted: true, remaining: available - units }
  },
})
// @snippet end reserveStock
