import { defineTablesFor } from '../../../src/schema/typed-tables.js'
import type { DB } from './db.js'

export const tables = defineTablesFor<DB>()({
  orders: {
    columns: {
      a: { type: 'integer', computed: (eb) => eb('prcie', '+', 1) },
      b: { type: 'integer', check: (eb) => eb('price', '>', 'abc') },
      c: { type: 'integer', default: 1, computed: (eb) => eb('price', '+', 1) },
    },
    checks: { d: (eb) => eb('price', '*', eb.ref('note')) },
  },
})
