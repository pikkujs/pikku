import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ConflictError,
  UnprocessableContentError,
} from '../../src/errors/errors.js'

describe('what a refusal says beyond its message', () => {
  test('a 422 carries the fields it refused', () => {
    const error = new UnprocessableContentError('bad', [
      { path: ['values', 'title'], rule: 'required' },
    ])
    assert.deepEqual(error.payload, {
      fields: [{ path: ['values', 'title'], rule: 'required' }],
    })
    assert.equal(error.message, 'bad')
  })

  test('a 422 with no fields has no payload, as before', () => {
    assert.equal(new UnprocessableContentError('bad').payload, undefined)
    assert.equal(new UnprocessableContentError('bad', []).payload, undefined)
  })

  test('a 409 carries what clashes or what still uses the record', () => {
    const taken = new ConflictError('exists', {
      fields: [{ path: ['slug'], rule: 'taken' }],
    })
    assert.equal(taken.payload?.fields?.[0]?.rule, 'taken')
    const used = new ConflictError('used', {
      linked: [
        {
          collection: 'lesson',
          label: 'Lessons',
          field: 'teacherId',
          count: 3,
        },
      ],
    })
    assert.equal(used.payload?.linked?.[0]?.count, 3)
    assert.equal(new ConflictError('plain').payload, undefined)
  })
})
