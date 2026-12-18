import { defineTablesFor } from '@pikku/kysely'
import type { DB } from './db.js'

export const tables = defineTablesFor<DB>()({
  orders: {
    columns: {
      // @ts-expect-error unknown column
      a: { type: 'integer', computed: (eb) => eb('prcie', '+', 1) },
      // @ts-expect-error wrong operand type
      b: { type: 'integer', check: (eb) => eb('price', '>', 'abc') },
      // @ts-expect-error computed with default
      c: { type: 'integer', default: 1, computed: (eb) => eb('price', '+', 1) },
    },
    // @ts-expect-error a check must return a predicate
    checks: { d: (eb) => eb('price', '*', eb.ref('note')) },
  },
})
