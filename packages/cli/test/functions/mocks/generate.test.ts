import assert from 'node:assert'
import { describe, test } from 'node:test'
import {
  echoInput,
  generateAnswer,
} from '../../../src/functions/mocks/generate.js'

describe('generateAnswer', () => {
  test('an array of $ref objects holding an empty-object field is generated', async () => {
    const schema = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'array',
      items: { $ref: '#/definitions/Message' },
      definitions: {
        Message: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            data: {},
            parts: { type: 'array', items: { $ref: '#/definitions/Part' } },
          },
          required: ['id'],
        },
        Part: { type: 'object', properties: { text: { type: 'string' } } },
      },
    }
    for (const scenario of ['healthy', 'empty', 'many'] as const) {
      const answer = (await generateAnswer({
        schema,
        scenario,
        seed: 1,
      })) as unknown[]
      assert.ok(Array.isArray(answer), scenario)
      assert.strictEqual(
        answer.length,
        scenario === 'empty' ? 0 : scenario === 'many' ? 50 : answer.length
      )
    }
  })

  test('an array reached through a union is generated in every scenario', async () => {
    const schema = {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          content: {
            anyOf: [
              { type: 'string' },
              {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { data: {}, text: { type: 'string' } },
                },
              },
            ],
          },
        },
      },
    }
    for (const scenario of ['healthy', 'empty', 'many'] as const)
      for (const seed of [1, 2, 3, 4, 5, 6])
        assert.ok(
          Array.isArray(await generateAnswer({ schema, scenario, seed }))
        )
  })

  test('a type that contains itself stops', async () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        children: { type: 'array', items: { $ref: '#/definitions/Node' } },
      },
      definitions: {
        Node: {
          type: 'object',
          properties: {
            children: { type: 'array', items: { $ref: '#/definitions/Node' } },
          },
        },
      },
    }
    assert.ok(await generateAnswer({ schema, scenario: 'healthy', seed: 1 }))
  })

  test('empty answers have a count of 0, and healthy ones do not have to', async () => {
    const schema = {
      type: 'object',
      properties: {
        items: { type: 'array', items: { type: 'string' } },
        totalCount: { type: 'integer' },
        page: { type: 'integer' },
      },
      required: ['items', 'totalCount', 'page'],
    }
    for (const seed of [1, 2, 3, 4, 5]) {
      const empty = (await generateAnswer({
        schema,
        scenario: 'empty',
        seed,
      })) as { items: unknown[]; totalCount: number }
      assert.deepStrictEqual(empty.items, [])
      assert.strictEqual(empty.totalCount, 0)
    }
  })

  const lengthOf = async (schema: object, scenario: any, seed = 1) =>
    ((await generateAnswer({ schema, scenario, seed })) as unknown[]).length

  test("an array never leaves the schema's own minItems and maxItems", async () => {
    const bounded = (minItems?: number, maxItems?: number) => ({
      type: 'array',
      items: { type: 'string' },
      ...(minItems === undefined ? {} : { minItems }),
      ...(maxItems === undefined ? {} : { maxItems }),
    })
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      assert.ok((await lengthOf(bounded(undefined, 1), 'healthy', seed)) <= 1)
      assert.ok((await lengthOf(bounded(undefined, 1), 'many', seed)) === 1)
      assert.strictEqual(
        await lengthOf(bounded(undefined, 10), 'many', seed),
        10
      )
      assert.strictEqual(
        await lengthOf(bounded(undefined, 1000), 'many', seed),
        50
      )
      assert.strictEqual(await lengthOf(bounded(3, 5), 'empty', seed), 3)
      assert.strictEqual(
        await lengthOf(bounded(undefined, 5), 'empty', seed),
        0
      )
      const healthy = await lengthOf(bounded(7, 9), 'healthy', seed)
      assert.ok(healthy >= 7 && healthy <= 9)
      assert.ok((await lengthOf(bounded(60, undefined), 'many', seed)) >= 60)
    }
    assert.strictEqual(await lengthOf(bounded(undefined, 0), 'healthy'), 0)
  })

  test('many applies to the outermost array only', async () => {
    const schema = {
      type: 'array',
      items: {
        type: 'object',
        properties: { tags: { type: 'array', items: { type: 'string' } } },
        required: ['tags'],
      },
    }
    const answer = (await generateAnswer({
      schema,
      scenario: 'many',
      seed: 1,
    })) as { tags: unknown[] }[]
    assert.strictEqual(answer.length, 50)
    for (const item of answer) assert.ok(item.tags.length <= 4)
  })
})

describe('echoInput', () => {
  test('copies into top-level fields only, never nested ones of the same name', () => {
    const answer = { id: 'a', name: 'n', child: { id: 'b', name: 'm' } }
    echoInput(answer, { id: 'x', name: 'y' })
    assert.deepStrictEqual(answer, {
      id: 'x',
      name: 'y',
      child: { id: 'b', name: 'm' },
    })
  })

  test('into a top-level array only the id-style field the input names', () => {
    const answer = [
      { projectId: 'a', name: 'n', nested: { projectId: 'z' } },
      { projectId: 'b', name: 'm' },
    ]
    echoInput(answer, { projectId: 'p', name: 'y' })
    assert.deepStrictEqual(answer, [
      { projectId: 'p', name: 'n', nested: { projectId: 'z' } },
      { projectId: 'p', name: 'm' },
    ])
  })
})
