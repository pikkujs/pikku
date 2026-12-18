import { defineTables } from '@pikku/core/db'

defineTables({
  orders: {
    columns: {
      price: { type: 'integer' },
      note: { type: 'text' },
      // @ts-expect-error unknown column on a new table
      a: { type: 'integer', computed: (r, op) => op.add(r.prcie, 1) },
      // @ts-expect-error numeric comparison with text
      b: { type: 'integer', check: (r, op) => op.greaterThan(r.price, 'abc') },
      // @ts-expect-error computed with default
      c: { type: 'integer', default: 1, computed: true },
      // @ts-expect-error migrations own storage too
      manual: { type: 'integer', stored: false, computed: true },
      // @ts-expect-error arithmetic on text
      d: { type: 'integer', computed: (r, op) => op.multiply(r.price, r.note) },
      // @ts-expect-error result has the wrong type
      e: { type: 'text', computed: (r, op) => op.add(r.price, 1) },
    },
    // @ts-expect-error a check must return a predicate
    checks: { positive: (r, op) => op.add(r.price, 1) },
  },
})
