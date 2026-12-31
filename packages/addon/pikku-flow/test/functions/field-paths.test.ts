import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { splitOut } from '../../src/functions/array/split-out.function.js'
import { editFields } from '../../src/functions/transform/edit-fields.function.js'
import { pick } from '../../src/functions/transform/pick.function.js'

const run = (fn: any, data: any) => fn.func({}, data)
const shared = Object.prototype as any
const refused = /is not a field path/

describe('field paths stay inside the item', () => {
  afterEach(() => {
    delete shared.leaked
  })

  test('editFields refuses to set or rename through __proto__', async () => {
    for (const operation of [
      { operation: 'set', field: '__proto__.leaked', value: 1 },
      { operation: 'rename', field: 'a', newName: '__proto__.leaked' },
    ]) {
      await assert.rejects(
        run(editFields, { item: { a: 1 }, operations: [operation] }),
        refused
      )
      assert.equal(shared.leaked, undefined)
    }
  })

  test('editFields refuses to remove through __proto__', async () => {
    shared.leaked = 1
    await assert.rejects(
      run(editFields, {
        item: {},
        operations: [{ operation: 'remove', field: '__proto__.leaked' }],
      }),
      refused
    )
    assert.equal(shared.leaked, 1)
  })

  test('pick does not write to the shared prototype', async () => {
    const item = JSON.parse('{"__proto__":{"leaked":1}}')
    await assert.rejects(
      run(pick, { item, fields: ['__proto__.leaked'] }),
      refused
    )
    assert.equal(shared.leaked, undefined)
  })

  test('a refused rename leaves the source where it was', async () => {
    const item = { a: { b: 1 } }
    await assert.rejects(
      run(editFields, {
        item,
        operations: [
          { operation: 'rename', field: 'a.b', newName: '__proto__.x' },
        ],
      }),
      refused
    )
    assert.deepEqual(item, { a: { b: 1 } })
  })

  test('reads follow only own fields and refuse __proto__', async () => {
    assert.deepEqual(await run(pick, { item: {}, fields: ['toString'] }), {
      item: {},
    })
    for (const field of ['__proto__', '__proto__.missing']) {
      await assert.rejects(run(splitOut, { item: {}, field }), refused)
      await assert.rejects(run(pick, { item: {}, fields: [field] }), refused)
    }
  })

  test('constructor.prototype is an ordinary path in the item', async () => {
    const path = 'constructor.prototype.leaked'
    const item = JSON.parse('{"constructor":{"prototype":{"leaked":1}}}')
    assert.deepEqual(await run(pick, { item, fields: [path] }), { item })
    await run(editFields, {
      item: {},
      operations: [{ operation: 'set', field: path, value: 1 }],
    })
    assert.equal(shared.leaked, undefined)
  })

  test('nested fields are still picked, edited and split out', async () => {
    const item = { a: { b: 1, c: 2 }, list: { of: [1, 2] } }
    assert.deepEqual(await run(pick, { item, fields: ['a.b'] }), {
      item: { a: { b: 1 } },
    })
    assert.deepEqual(
      await run(editFields, {
        item: structuredClone(item),
        operations: [
          { operation: 'set', field: 'x.y', value: 3 },
          { operation: 'remove', field: 'a.c' },
          { operation: 'rename', field: 'a.b', newName: 'a.d' },
          { operation: 'remove', field: 'missing.field' },
        ],
      }),
      { a: { d: 1 }, list: { of: [1, 2] }, x: { y: 3 } }
    )
    assert.deepEqual(await run(splitOut, { item, field: 'list.of' }), {
      items: [
        { a: { b: 1, c: 2 }, list: {}, value: 1 },
        { a: { b: 1, c: 2 }, list: {}, value: 2 },
      ],
    })
  })
})
