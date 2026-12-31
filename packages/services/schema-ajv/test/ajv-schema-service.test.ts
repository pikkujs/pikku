import { test, describe } from 'node:test'
import * as assert from 'node:assert/strict'
import type { Logger } from '@pikku/core/services' // Mock Logger for testing
import { AjvSchemaService } from '../src/ajv-schema-service.js'

const mockLogger = {
  debug: (message) => console.log(`[DEBUG]: ${message}`),
  error: () => {},
} as unknown as Logger

describe('AjvSchemaService', () => {
  test('compileSchema adds a new schema and validates successfully', async () => {
    const service = new AjvSchemaService(mockLogger)

    const schemaName = 'TestSchema'
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
      },
      required: ['name'],
    }

    service.compileSchema(schemaName, schema)

    const schemaNames = service.getSchemaNames()
    assert.ok(schemaNames.has(schemaName), 'Schema name should be registered.')

    service.validateSchema(schemaName, { name: 'Test User' }) // No exception expected
  })

  test('compileSchema throws an error for invalid schema', async () => {
    const service = new AjvSchemaService(mockLogger)

    const invalidSchema = {
      type: 'object',
      properties: {
        name: { type: 'invalid-type' }, // Invalid type
      },
    }

    assert.throws(
      () => service.compileSchema('InvalidSchema', invalidSchema),
      /data\/properties\/name\/type/,
      'Expected error when compiling invalid schema'
    )
  })

  // test('validateSchema throws an error for invalid data', async () => {
  //     const service = new AjvSchemaService(mockLogger);

  //     const schemaName = 'TestSchema';
  //     const schema = {
  //         type: 'object',
  //         properties: {
  //             age: { type: 'integer', minimum: 18 },
  //         },
  //         required: ['age'],
  //     };

  //     service.compileSchema(schemaName, schema);

  //     assert.throws(
  //         () => service.validateSchema(schemaName, { age: 16 }),
  //         /should be >= 18/,
  //         'Expected validation error for age below 18'
  //     );
  // });

  test('validateSchema throws error for missing schema', async () => {
    const service = new AjvSchemaService(mockLogger)

    assert.throws(
      () => service.validateSchema('NonExistentSchema', {}),
      { name: 'Error', message: 'Missing validator for NonExistentSchema' },
      'Expected error when validating against a missing schema'
    )
  })

  test('getSchemaNames returns all registered schema names', async () => {
    const service = new AjvSchemaService(mockLogger)

    const schema1 = { type: 'object', properties: { key: { type: 'string' } } }
    const schema2 = {
      type: 'object',
      properties: { value: { type: 'number' } },
    }

    service.compileSchema('Schema1', schema1)
    service.compileSchema('Schema2', schema2)

    const schemaNames = service.getSchemaNames()

    assert.deepStrictEqual(
      Array.from(schemaNames),
      ['Schema1', 'Schema2'],
      'Expected both schema names to be registered.'
    )
  })

  test('a refusal names each value that was refused', () => {
    const service = new AjvSchemaService(mockLogger)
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

  test('a nullable value of the right type does not report a wrong type', () => {
    const service = new AjvSchemaService(mockLogger)
    service.compileSchema('Nullable', {
      type: 'object',
      properties: {
        body: { anyOf: [{ type: 'string', maxLength: 3 }, { type: 'null' }] },
      },
    })
    let thrown: any
    try {
      service.validateSchema('Nullable', { body: 'too long' })
    } catch (error) {
      thrown = error
    }
    assert.deepEqual(thrown.payload.fields, [
      { path: ['body'], rule: 'maxLength', limit: 3 },
    ])
  })

  const refusal = (schema: any, value: any) => {
    const service = new AjvSchemaService(mockLogger)
    service.compileSchema('S', schema)
    try {
      service.validateSchema('S', value)
    } catch (error: any) {
      return error.payload.fields
    }
    assert.fail('expected a refusal')
  }

  test('a failure no child names is kept as invalid', () => {
    assert.deepEqual(
      refusal(
        {
          type: 'object',
          properties: { name: { not: { const: 'reserved' } } },
        },
        { name: 'reserved' }
      ),
      [{ path: ['name'], rule: 'invalid' }]
    )
  })

  test('a property named by an empty string, or with a slash, keeps its own path', () => {
    const fields = refusal(
      {
        type: 'object',
        properties: {
          '': { type: 'string' },
          'a/b': { type: 'string' },
          a: { type: 'object', properties: { b: { type: 'string' } } },
        },
      },
      { '': 1, 'a/b': 1, a: { b: 1 } }
    )
    assert.deepEqual(
      fields.map((f: any) => f.path),
      [[''], ['a/b'], ['a', 'b']]
    )
  })

  test('a schema that refers to itself through $defs validates at any depth', () => {
    const service = new AjvSchemaService(mockLogger)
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

  test('a 2020-12 schema from zod and a draft-07 schema from a TypeScript type both compile', () => {
    const service = new AjvSchemaService(mockLogger)
    service.compileSchema('FromZod', {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        between: {
          type: 'array',
          prefixItems: [{ type: 'number' }, { type: 'number' }],
          minItems: 2,
          maxItems: 2,
        },
      },
      additionalProperties: false,
    })
    service.compileSchema('FromType', {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      properties: {
        between: {
          type: 'array',
          items: [{ type: 'number' }, { type: 'number' }],
          minItems: 2,
          maxItems: 2,
        },
      },
      additionalProperties: false,
    })
    for (const name of ['FromZod', 'FromType']) {
      service.validateSchema(name, { between: [1, 2] })
      assert.throws(() => service.validateSchema(name, { between: [1, 'x'] }))
    }
  })
})
