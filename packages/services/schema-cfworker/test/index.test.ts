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
})
