import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { valueSchema } from '../../../../src/functions/wirings/collections/collection-columns.js'
import type { CollectionColumn } from '../../../../src/functions/wirings/collections/collection-model.types.js'

const text = (extra: Partial<CollectionColumn> = {}): CollectionColumn => ({
  name: 'title',
  type: 'text',
  family: 'text',
  nullable: false,
  hasDefault: false,
  hasOnUpdate: false,
  primaryKey: false,
  security: 'public',
  form: 'plain',
  inputFalse: false,
  ...extra,
})

// The generated source is a zod expression; evaluate it to check what it takes.
const schemaOf = (column: CollectionColumn) =>
  new Function('z', `return ${valueSchema(column)}`)(z) as z.ZodType

describe('valueSchema for a required text', () => {
  test('refuses the empty and the blank', () => {
    const schema = schemaOf(text())
    assert.equal(schema.safeParse('').success, false)
    assert.equal(schema.safeParse('   ').success, false)
    assert.equal(schema.safeParse('a').success, true)
  })

  test('refuses the blank when it sets its own minimum length', () => {
    const schema = schemaOf(text({ minLength: 1, maxLength: 200 }))
    assert.equal(schema.safeParse('   ').success, false)
    assert.equal(schema.safeParse('a').success, true)
  })

  test('a minimum of 0 allows the empty', () => {
    const schema = schemaOf(text({ minLength: 0 }))
    assert.equal(schema.safeParse('').success, true)
  })

  test('a nullable text allows the blank', () => {
    assert.equal(
      schemaOf(text({ nullable: true })).safeParse('  ').success,
      true
    )
  })
})
