import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { Logger } from '@pikku/core/services'
import { CFWorkerSchemaService } from '../src/index.js'

const mockLogger = { debug() {}, error() {} } as unknown as Logger

describe('@pikku/schema-cfworker', () => {
  test('exports the cfworker schema service API', () => {
    assert.equal(typeof CFWorkerSchemaService, 'function')
  })

  test('a refusal names each value that was refused', () => {
    const service = new CFWorkerSchemaService(mockLogger)
    service.compileSchema('Fields', {
      type: 'object',
      properties: {
        values: {
          type: 'object',
          properties: {
            title: { type: 'string', maxLength: 5 },
            position: { type: 'integer' },
          },
          required: ['title', 'teacherId'],
        },
      },
      required: ['values'],
    })
    let thrown: any
    try {
      service.validateSchema('Fields', {
        values: { title: 'too long', position: 'abc' },
      })
    } catch (error) {
      thrown = error
    }
    const fields = thrown.payload.fields
    const has = (path: string[], rule: string) =>
      fields.some(
        (f: any) => f.path.join('.') === path.join('.') && f.rule === rule
      )
    assert.ok(has(['values', 'teacherId'], 'required'))
    assert.ok(has(['values', 'title'], 'maxLength'))
    assert.ok(has(['values', 'position'], 'type'))
    assert.equal(fields.find((f: any) => f.rule === 'maxLength').limit, 5)
    assert.match(thrown.message, /./, 'the message stays')
  })

  const refusal = (schema: any, value: any) => {
    const service = new CFWorkerSchemaService(mockLogger)
    service.compileSchema('S', schema)
    try {
      service.validateSchema('S', value)
    } catch (error: any) {
      return error.payload.fields
    }
    assert.fail('expected a refusal')
  }

  test('a rule without a name of its own is kept as invalid, wrappers are not', () => {
    assert.deepEqual(
      refusal(
        {
          type: 'object',
          properties: {
            tags: { type: 'array', maxItems: 1 },
            name: { not: { const: 'x' } },
          },
          additionalProperties: false,
        },
        { tags: ['a', 'b'], name: 'x', extra: 1 }
      ),
      [
        { path: ['tags'], rule: 'invalid', limit: 1 },
        { path: ['name'], rule: 'invalid' },
        { path: ['extra'], rule: 'invalid' },
      ]
    )
  })

  test('a limit behind a $ref is read from what it points at', () => {
    assert.deepEqual(
      refusal(
        {
          type: 'object',
          $defs: { short: { type: 'string', maxLength: 3 } },
          properties: { body: { $ref: '#/$defs/short' } },
        },
        { body: 'too long' }
      ),
      [{ path: ['body'], rule: 'maxLength', limit: 3 }]
    )
  })

  test('a missing property keeps the quotes in its name', () => {
    assert.deepEqual(refusal({ type: 'object', required: ['a"b'] }, {}), [
      { path: ['a"b'], rule: 'required' },
    ])
  })

  test('a property named by an empty string keeps its own path', () => {
    assert.deepEqual(
      refusal(
        { type: 'object', properties: { '': { type: 'string' } } },
        { '': 1 }
      ),
      [{ path: [''], rule: 'type' }]
    )
  })

  test('a nullable value of the right type does not report a wrong type', () => {
    assert.deepEqual(
      refusal(
        {
          type: 'object',
          properties: {
            body: {
              anyOf: [{ type: 'string', maxLength: 3 }, { type: 'null' }],
            },
          },
        },
        { body: 'too long' }
      ),
      [{ path: ['body'], rule: 'maxLength', limit: 3 }]
    )
  })
})
