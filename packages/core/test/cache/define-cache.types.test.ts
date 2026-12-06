import type { StandardSchemaV1 } from '@standard-schema/spec'
import { defineCache } from '../../src/cache/define-cache.js'

type Shape = { id: number }
const schema: StandardSchemaV1<Shape, Shape> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) => ({ value: value as Shape }),
  },
}
const handle = defineCache({ prefix: 'p', schema, ttl: '1min' })

import { test } from 'node:test'

const typed = async (): Promise<void> => {
  await handle.set(undefined, 'k', { id: 1 })
  // @ts-expect-error the value must match the schema's input
  await handle.set(undefined, 'k', { id: 'one' })
  const read: Shape | undefined = await handle.get(undefined, 'k')
  read?.id satisfies number | undefined
}

test('typed', async () => {
  await typed()
})
