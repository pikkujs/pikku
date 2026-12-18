import { defineTablesFor } from '@pikku/kysely'
import type { TablesDeclaration } from '@pikku/core/db'
import type { DB } from './db.js'

export const tables = defineTablesFor<DB>()({
  orders: {
    columns: {
      price: { type: 'integer', required: true },
      quantity: { type: 'integer', check: (eb) => eb('quantity', '>', 0) },
      total: {
        type: 'integer',
        computed: (eb) => eb('price', '*', eb.ref('quantity')),
      },
    },
    checks: { fits: (eb) => eb('quantity', '<=', eb.ref('price')) },
  },
  brandNew: {
    columns: {
      a: { type: 'integer' },
      b: { type: 'integer', computed: (eb) => eb('a', '+', 1) },
    },
  },
})
export const declaration: TablesDeclaration = tables
type Columns = keyof (typeof tables)['orders']['columns']
export const literal: Columns = 'total'
// @ts-expect-error column names must stay literal, as defineCollections reads them
export const unknownColumn: Columns = 'nope'
