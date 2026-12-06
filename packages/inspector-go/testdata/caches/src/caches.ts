import { z } from 'zod'
import { defineCache } from '@pikku/core/cache'

// Not a golden fixture (no pikku.config.json): schema generation needs the real
// zod at runtime, and this only checks what the visitor reads. `zod` here is a
// stand-in under node_modules, so no install is needed.
export const itemsSchema = z.string()
export const otherSchema = z.string()

defineCache({
  prefix: 'items',
  schema: itemsSchema,
  ttl: '5min',
  description: 'The item list',
})

defineCache({ prefix: 'seconds', schema: itemsSchema, ttl: 3600 })

// each of these is a critical error and records nothing
defineCache({ prefix: 'bad prefix', schema: itemsSchema, ttl: '5min' })
defineCache({ prefix: 'short', schema: itemsSchema, ttl: '30s' })
defineCache({ prefix: 'millis', schema: itemsSchema, ttl: '500ms' })
defineCache({ prefix: 'under', schema: itemsSchema, ttl: 59 })
const TTL = '5min'
defineCache({ prefix: 'computed', schema: itemsSchema, ttl: TTL })
const PREFIX = 'named'
defineCache({ prefix: PREFIX, schema: itemsSchema, ttl: '5min' })
defineCache({ prefix: 'schemaless', ttl: '5min' })
// the same prefix again with another schema clashes with 'items'
defineCache({ prefix: 'items', schema: otherSchema, ttl: '5min' })
