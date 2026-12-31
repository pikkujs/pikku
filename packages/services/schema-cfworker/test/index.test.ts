import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { Logger } from '@pikku/core/services'
import { CFWorkerSchemaService } from '../src/index.js'

const mockLogger = { debug() {}, error() {} } as unknown as Logger

describe('@pikku/schema-cfworker', () => {
  test('exports the cfworker schema service API', () => {
    assert.equal(typeof CFWorkerSchemaService, 'function')
  })

  test('validates frozen inputs without applying defaults to them', () => {
    const service = new CFWorkerSchemaService(mockLogger)
    assert.equal(service.validatesWithoutMutation, true)
    service.compileSchema('Frozen', {
      type: 'object',
      properties: {
        nested: {
          type: 'object',
          properties: { count: { type: 'integer', default: 2 } },
        },
      },
    })
    const input = Object.freeze({ nested: Object.freeze({}) })
    service.validateSchema('Frozen', input)
    assert.deepEqual(input.nested, {})
    assert.throws(() =>
      service.validateSchema('Frozen', {
        nested: Object.freeze({ count: 'x' }),
      })
    )
  })

  test('does not opt overridden validators into shared inputs', () => {
    class CustomValidator extends CFWorkerSchemaService {
      override validateSchema(_name: string, input: { count?: number }) {
        input.count ??= 2
      }
    }
    assert.equal(
      new CustomValidator(mockLogger).validatesWithoutMutation,
      false
    )
  })

  test('a schema that was never compiled is refused with an error', () => {
    assert.throws(
      () => new CFWorkerSchemaService(mockLogger).validateSchema('Gone', {}),
      { name: 'Error', message: 'Missing validator for Gone' }
    )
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

  test('a schema that refers to itself through $defs validates at any depth', () => {
    const service = new CFWorkerSchemaService(mockLogger)
    // The shape a collection's list filter has: groups of groups of conditions.
    service.compileSchema('Query', {
      type: 'object',
      properties: { filter: { $ref: '#/$defs/Filter' } },
      additionalProperties: false,
      $defs: {
        Filter: {
          anyOf: [
            {
              type: 'object',
              properties: {
                price: {
                  type: 'object',
                  properties: { gt: { type: 'number' } },
                  additionalProperties: false,
                },
              },
              additionalProperties: false,
            },
            {
              type: 'object',
              properties: {
                and: {
                  type: 'array',
                  minItems: 1,
                  items: { $ref: '#/$defs/Filter' },
                },
              },
              required: ['and'],
              additionalProperties: false,
            },
            {
              type: 'object',
              properties: { not: { $ref: '#/$defs/Filter' } },
              required: ['not'],
              additionalProperties: false,
            },
          ],
        },
      },
    })
    const valid = (value: unknown) => {
      try {
        service.validateSchema('Query', value)
        return true
      } catch {
        return false
      }
    }
    assert.ok(
      valid({ filter: { and: [{ not: { and: [{ price: { gt: 1 } }] } }] } })
    )
    assert.ok(
      !valid({ filter: { and: [{ not: { and: [{ cost: { gt: 1 } }] } }] } })
    )
    assert.ok(
      !valid({ filter: { and: [{ not: { and: [{ price: { gt: '1' } }] } }] } })
    )
    assert.ok(!valid({ filter: { and: [] } }))
  })
})

describe('a body kept as raw bytes', () => {
  // The schema of a webhook source's body: an object of JSON values. A
  // multipart or encoded request reaches it as `{ data: ArrayBuffer }`.
  test('passes a schema of JSON values', () => {
    const service = new CFWorkerSchemaService(mockLogger)
    service.compileSchema('WebhookSourceBody', {
      type: 'object',
      propertyNames: { type: 'string' },
      additionalProperties: { $ref: '#/$defs/Json' },
      $defs: {
        Json: {
          anyOf: [
            { type: 'string' },
            { type: 'number' },
            { type: 'boolean' },
            { type: 'null' },
            { type: 'array', items: { $ref: '#/$defs/Json' } },
            {
              type: 'object',
              additionalProperties: { $ref: '#/$defs/Json' },
            },
          ],
        },
      },
    })
    service.validateSchema('WebhookSourceBody', { data: new ArrayBuffer(3) })
    assert.throws(() =>
      service.validateSchema('WebhookSourceBody', { data: () => 1 })
    )
  })
})
