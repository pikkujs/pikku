import { pikkuAtomicFunc } from '@pikku/core/services'
import { z } from 'zod'

export const inventorySnapshot = pikkuAtomicFunc({
  name: 'Inventory snapshot',
  description: 'Read expired leases, inventory and queue lengths together.',
  input: z.strictObject({ limit: z.int() }),
  output: z.object({
    expired: z.array(z.string()),
    pending: z.int(),
    events: z.int(),
    stock: z.record(z.string(), z.int()),
  }),
  func: async (store, { limit }) => {
    return {
      expired: await store.expired('holds', limit),
      pending: await store.fieldCount('labels'),
      events: await store.streamLength('history'),
      stock: await store.counters('stock', limit),
    }
  },
})

export const countExpired = pikkuAtomicFunc({
  name: 'Count expired holds',
  description: 'Record the size of a nonempty batch of expired holds.',
  input: z.strictObject({ limit: z.int() }),
  output: z.boolean(),
  func: async (store, { limit }) => {
    const ids = await store.expired('holds', limit)
    if (ids.length === 0) return false
    await store.increment('metrics', 'expired', ids.length)
    return true
  },
})

export const labelItem = pikkuAtomicFunc({
  name: 'Label item',
  description: 'Record a versioned label change, including removal.',
  input: z.strictObject({
    sku: z.string(),
    label: z.string().nullable(),
    stream: z.string(),
    version: z.int(),
  }),
  output: z.boolean(),
  func: async (store, { sku, label, version, stream }) => {
    if ((await store.get('versions', sku)) !== version) return false
    await store.appendFields(stream, { item: sku, version: version + 1 }, 1000)
    await store.increment('versions', sku, 1)
    await store.set('labels', sku, label)
    return true
  },
})

export const reserveItems = pikkuAtomicFunc({
  name: 'Reserve items',
  description: 'Check the whole order before reserving any of its items.',
  input: z.strictObject({
    items: z.array(z.object({ sku: z.string(), units: z.int().positive() })),
  }),
  output: z.boolean(),
  func: async (store, { items }) => {
    for (const item of items) {
      if ((await store.get('stock', item.sku)) < item.units) return false
    }
    for (const item of items) {
      await store.decrement('stock', item.sku, item.units)
    }
    return true
  },
})
