import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { groupBy } from '../../../src/functions/array/group-by.function.js'

const call = (data: any) => (groupBy as any).func({}, data)

describe('flow:groupBy', () => {
  test('groups by values that are also names of built-in object members', async () => {
    const items = ['constructor', '__proto__', 'a', 'constructor'].map(
      (kind, id) => ({ kind, id })
    )
    const { groups } = await call({ items, field: 'kind' })
    assert.deepEqual(Object.keys(groups).sort(), [
      '__proto__',
      'a',
      'constructor',
    ])
    assert.deepEqual(groups.constructor, [items[0], items[3]])
  })

  test('keeps items with different objects in the field apart', async () => {
    const items = [{ owner: { id: 1 } }, { owner: { id: 2 } }]
    const { groups } = await call({ items, field: 'owner' })
    assert.deepEqual(groups, {
      '{"id":1}': [items[0]],
      '{"id":2}': [items[1]],
    })
  })

  test('accepts text that reads [object Object], and objects JSON cannot write', async () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    const kinds = ['[object Object]', loop, { n: 1n }, { toJSON: () => {} }]
    const items = kinds.map((kind) => ({ kind }))
    const { groups } = await call({ items, field: 'kind' })
    assert.deepEqual(Object.keys(groups), ['[object Object]'])
    assert.equal(groups['[object Object]'].length, 4)
  })
})
