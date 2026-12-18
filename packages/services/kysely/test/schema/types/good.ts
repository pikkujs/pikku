import { defineTables, type TablesDeclaration } from '@pikku/core/db'

export const tables = defineTables({
  customer: { declareOnly: true, columns: { id: { security: 'private' } } },
  orders: {
    columns: {
      customerId: { references: 'customer.id' },
      price: { type: 'integer', required: true },
      quantity: {
        type: 'integer',
        check: (row, op) => op.greaterThan(row.quantity, 0),
      },
      total: {
        type: 'integer',
        computed: (row, op) => op.multiply(row.price, row.quantity),
      },
      score: { type: 'real', computed: true },
    },
    checks: { fits: (row, op) => op.atMost(row.quantity, row.price) },
  },
  brandNew: {
    columns: {
      a: { type: 'integer' },
      b: { type: 'integer', computed: (row, op) => op.add(row.a, 1) },
    },
  },
})
export const declaration: TablesDeclaration = tables
type Columns = keyof (typeof tables)['orders']['columns']
export const literal: Columns = 'total'
// @ts-expect-error column names must stay literal, as defineCollections reads them
export const unknownColumn: Columns = 'nope'
