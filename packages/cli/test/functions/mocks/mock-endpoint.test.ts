import assert from 'node:assert'
import { afterEach, describe, test } from 'node:test'
import {
  answerMock,
  catalogOf,
  MAX_DELAY_MS,
  scenariosOf,
  type MockFunctionMeta,
  type MockProject,
} from '../../../src/functions/mocks/mock-endpoint.js'
import type { Mock } from '../../../src/functions/mocks/read.js'

const OUTPUT = {
  $ref: '#/definitions/Listing',
  definitions: {
    Listing: {
      type: 'object',
      required: ['projectKey', 'email', 'rows'],
      properties: {
        projectKey: { type: 'string' },
        email: { type: 'string' },
        createdAt: { type: 'string' },
        rows: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' } } },
        },
      },
    },
  },
}

const META: MockFunctionMeta = {
  outputSchemaName: 'Listing',
  sessionless: false,
  permissions: [{ type: 'wire' }],
  throws: [
    { name: 'ProjectNotFound', status: 404, message: 'No such project' },
  ],
}

const project = (mocks: Mock[] = []): MockProject => ({
  functionMeta: (name) => (name === 'listBookings' ? META : undefined),
  schema: (name) => (name === 'Listing' ? OUTPUT : undefined),
  mocks: async () => mocks,
})

const ask = (extra: Record<string, string | unknown>, mocks?: Mock[]) =>
  answerMock({ functionName: 'listBookings', ...extra } as any, project(mocks))

describe('mock answers', () => {
  const env = process.env.NODE_ENV
  afterEach(() => {
    process.env.NODE_ENV = env
  })

  test('healthy is the default and fills lists', async () => {
    const answer = await ask({})
    assert.strictEqual(answer.status, 200)
    const body = answer.body as { rows: unknown[]; email: string }
    assert.ok(body.rows.length >= 2)
    assert.match(body.email, /@/)
  })

  test('empty gives empty lists and many a long one', async () => {
    assert.deepStrictEqual(
      ((await ask({ scenario: 'empty' })).body as any).rows,
      []
    )
    assert.strictEqual(
      ((await ask({ scenario: 'many' })).body as any).rows.length,
      50
    )
  })

  test('the same function and scenario answer the same, and a seed changes it', async () => {
    const a = await ask({ scenario: 'healthy' })
    const b = await ask({ scenario: 'healthy' })
    const c = await ask({ scenario: 'healthy', seed: '7' })
    assert.deepStrictEqual(a.body, b.body)
    assert.notDeepStrictEqual(a.body, c.body)
  })

  test('ids in the input are echoed into matching fields', async () => {
    const answer = await ask({ input: { projectKey: 'acme' } })
    assert.strictEqual((answer.body as any).projectKey, 'acme')
  })

  test('each error class, the session and the permission one answer with their status', async () => {
    const found = await ask({ scenario: 'ProjectNotFound' })
    assert.deepStrictEqual(
      [found.status, found.body],
      [404, { name: 'ProjectNotFound', message: 'No such project' }]
    )
    assert.strictEqual(
      (await ask({ scenario: 'UnauthorizedError' })).status,
      401
    )
    assert.strictEqual((await ask({ scenario: 'ForbiddenError' })).status, 403)
    assert.strictEqual((await ask({ scenario: 'error' })).status, 500)
  })

  test('a .mocks file overrides the generated answer of the same name', async () => {
    const file: Mock = {
      name: 'healthy',
      hasData: true,
      data: { rows: ['mine'] },
      problems: [],
    }
    assert.deepStrictEqual((await ask({}, [file])).body, { rows: ['mine'] })
    const added: Mock = {
      name: 'closed',
      hasData: true,
      data: {},
      meta: { status: 423, delayMs: 5 },
      problems: [],
    }
    const answer = await ask({ scenario: 'closed' }, [added])
    assert.deepStrictEqual([answer.status, answer.delayMs], [423, 5])
    assert.strictEqual(
      (await ask({ scenario: 'closed', delay: '9' }, [added])).delayMs,
      9
    )
  })

  test('an unknown scenario is a 404 that lists the available ones', async () => {
    const answer = await ask({ scenario: 'nope' })
    assert.strictEqual(answer.status, 404)
    const { message } = answer.body as { message: string }
    for (const name of [
      'healthy',
      'empty',
      'many',
      'ProjectNotFound',
      'UnauthorizedError',
    ])
      assert.ok(message.includes(name), message)
    assert.ok(!message.includes('slow'))
    assert.strictEqual(
      (await answerMock({ functionName: 'ghost' }, project())).status,
      404
    )
  })

  test('delay applies to any scenario, including a failure, and is checked', async () => {
    assert.strictEqual((await ask({ delay: '3000' })).delayMs, 3000)
    const slowFailure = await ask({ scenario: 'ProjectNotFound', delay: '10' })
    assert.deepStrictEqual([slowFailure.status, slowFailure.delayMs], [404, 10])
    for (const bad of ['-1', '1.5', 'abc', String(MAX_DELAY_MS + 1)])
      assert.strictEqual((await ask({ delay: bad })).status, 400, bad)
    assert.strictEqual(
      (await ask({ delay: String(MAX_DELAY_MS) })).delayMs,
      MAX_DELAY_MS
    )
    assert.strictEqual((await ask({ seed: 'x' })).status, 400)
  })

  test('a production process serves nothing', async () => {
    process.env.NODE_ENV = 'production'
    assert.strictEqual((await ask({})).status, 404)
  })

  test('scenariosOf lists generated, error and file scenarios once each', () => {
    const file: Mock = { name: 'closed', hasData: true, problems: [] }
    assert.deepStrictEqual(scenariosOf(META, [file]), [
      'healthy',
      'empty',
      'many',
      'ProjectNotFound',
      'UnauthorizedError',
      'ForbiddenError',
      'error',
      'closed',
    ])
  })
})

describe('catalogOf', () => {
  test('lists rpc names with an output schema, sorted, with kinds, statuses and files', async () => {
    const file = (name: string): Mock => ({ name, hasData: true, problems: [] })
    const catalog = await catalogOf(
      { zeta: 'listBookings', alias: 'listBookings', bare: 'bare' },
      {
        ...project([file('busy')]),
        functionMeta: (name) =>
          name === 'listBookings'
            ? { ...META, description: 'Lists bookings' }
            : name === 'bare'
              ? {}
              : undefined,
      } as MockProject
    )
    assert.deepStrictEqual(
      catalog.functions.map((f) => [f.name, f.description]),
      [
        ['alias', 'Lists bookings'],
        ['zeta', 'Lists bookings'],
      ]
    )
    const names = catalog.functions[0]!.scenarios
    assert.deepStrictEqual(
      names.map((s) => s.name),
      scenariosOf(META, [file('busy')])
    )
    assert.deepStrictEqual(
      names.filter((s) => s.kind !== 'error').map((s) => s.kind),
      ['healthy', 'empty', 'many', 'file']
    )
    assert.deepStrictEqual(
      names.find((s) => s.name === 'ProjectNotFound'),
      {
        name: 'ProjectNotFound',
        kind: 'error',
        status: 404,
        message: 'No such project',
      }
    )
    assert.deepStrictEqual(
      names.find((s) => s.name === 'error'),
      {
        name: 'error',
        kind: 'error',
        status: 500,
        message: null,
      }
    )
  })
})
