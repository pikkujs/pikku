import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { computeSurfaceDiff } from '../../src/utils/surface-diff.js'
import type { Surface } from '../../src/utils/surface.js'

const surface = (partial: Partial<Surface> = {}): Surface => ({
  schemaVersion: 1,
  generatedAt: '2026-01-01T00:00:00.000Z',
  functions: {},
  schemas: {},
  wirings: {},
  publishedVersions: {},
  ...partial,
})

const fn = (
  key: string,
  version = 1,
  schemas: Partial<{ input: string; output: string }> = {}
) => ({
  key,
  version,
  inputSchemaName: schemas.input ?? null,
  outputSchemaName: schemas.output ?? null,
})

const object = (
  properties: Record<string, unknown>,
  required: string[] = []
) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const str = { type: 'string' }

const changeFor = (
  changes: ReturnType<typeof computeSurfaceDiff>,
  id: string
) => changes.changes.find((c) => c.id === id)

describe('computeSurfaceDiff — verdict', () => {
  test('a removed function is major', () => {
    const result = computeSurfaceDiff(
      surface({ functions: { getUser: fn('getUser') } }),
      surface(),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.equal(changeFor(result, 'getUser')?.breaking, true)
    assert.equal(result.summary.removed, 1)
  })

  test('an added function is minor', () => {
    const result = computeSurfaceDiff(
      surface(),
      surface({ functions: { archiveUser: fn('archiveUser') } }),
      'prod'
    )
    assert.equal(result.verdict, 'minor')
    assert.equal(changeFor(result, 'archiveUser')?.breaking, false)
  })

  test('an unchanged surface is patch — the release is internal work', () => {
    const both = { functions: { getUser: fn('getUser') } }
    const result = computeSurfaceDiff(surface(both), surface(both), 'prod')
    assert.equal(result.verdict, 'patch')
    assert.deepEqual(result.changes, [])
  })

  test('the baseline is recorded on the artifact', () => {
    const result = computeSurfaceDiff(
      surface(),
      surface(),
      'https://api.acme.com/surface.json'
    )
    assert.equal(result.baseline, 'https://api.acme.com/surface.json')
  })
})

describe('computeSurfaceDiff — function schemas', () => {
  const withSchemas = (
    input: Record<string, unknown>,
    output: Record<string, unknown>
  ) =>
    surface({
      functions: {
        getUser: fn('getUser', 1, {
          input: 'GetUserInput',
          output: 'GetUserOutput',
        }),
      },
      schemas: { GetUserInput: input, GetUserOutput: output },
    })

  test('a newly required input field makes the release major', () => {
    const result = computeSurfaceDiff(
      withSchemas(object({ id: str }, ['id']), object({ name: str }, ['name'])),
      withSchemas(
        object({ id: str, tenant: str }, ['id', 'tenant']),
        object({ name: str }, ['name'])
      ),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.deepEqual(changeFor(result, 'getUser')?.reasons, [
      'input.tenant: required field added',
    ])
  })

  test('a new optional input field is minor, not major', () => {
    const result = computeSurfaceDiff(
      withSchemas(object({ id: str }, ['id']), object({ name: str }, ['name'])),
      withSchemas(
        object({ id: str, tenant: str }, ['id']),
        object({ name: str }, ['name'])
      ),
      'prod'
    )
    assert.equal(result.verdict, 'minor')
    assert.equal(changeFor(result, 'getUser')?.status, 'modified')
    assert.equal(changeFor(result, 'getUser')?.breaking, false)
  })

  test('a removed output field makes the release major', () => {
    const result = computeSurfaceDiff(
      withSchemas(
        object({ id: str }, ['id']),
        object({ name: str, email: str }, ['name'])
      ),
      withSchemas(object({ id: str }, ['id']), object({ name: str }, ['name'])),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.deepEqual(changeFor(result, 'getUser')?.reasons, [
      'output.email: field removed',
    ])
  })

  test('an unavailable schema falls back to the contract hash and is treated as breaking', () => {
    const before = surface({
      functions: {
        getUser: {
          ...fn('getUser', 1, { input: 'GetUserInput' }),
          contractHash: 'aaaa',
        },
      },
    })
    const after = surface({
      functions: {
        getUser: {
          ...fn('getUser', 1, { input: 'GetUserInput' }),
          contractHash: 'bbbb',
        },
      },
    })
    const result = computeSurfaceDiff(before, after, 'prod')
    assert.equal(result.verdict, 'major')
    assert.match(
      changeFor(result, 'getUser')?.reasons[0] ?? '',
      /contract hash changed/
    )
  })

  test('an equal contract hash with no schemas is not a change', () => {
    const both = surface({
      functions: {
        getUser: { ...fn('getUser'), contractHash: 'aaaa' },
      },
    })
    const result = computeSurfaceDiff(both, both, 'prod')
    assert.equal(result.verdict, 'patch')
  })
})

describe('computeSurfaceDiff — versions', () => {
  const schemas = {
    ById: object({ id: str }, ['id']),
    ByIdAndTenant: object({ id: str, tenant: str }, ['id', 'tenant']),
  }
  const v1 = fn('getUser', 1, { input: 'ById' })
  const v2 = fn('getUser', 2, { input: 'ByIdAndTenant' })
  const published = (functions: Surface['functions'], ...versions: number[]) =>
    surface({ functions, schemas, publishedVersions: { getUser: versions } })

  test('a new version next to the old one deprecates it, and is minor', () => {
    const result = computeSurfaceDiff(
      published({ getUser: v1 }, 1),
      published({ 'getUser@v1': v1, 'getUser@v2': v2 }, 1, 2),
      'prod'
    )
    assert.equal(result.verdict, 'minor')
    assert.deepEqual(
      result.changes.map((c) => [c.id, c.status, c.breaking]),
      [
        ['getUser@v2', 'added', false],
        ['getUser@v1', 'deprecated', false],
      ]
    )
    assert.match(
      changeFor(result, 'getUser@v1')?.reasons[0] ?? '',
      /replaced by getUser@v2/
    )
    assert.equal(result.summary.deprecated, 1)
  })

  test('an old version is deprecated once, not in every release after', () => {
    const both = published({ 'getUser@v1': v1, 'getUser@v2': v2 }, 1, 2)
    assert.equal(computeSurfaceDiff(both, both, 'prod').verdict, 'patch')
  })

  test('removing a deprecated version is major, whatever the manifest remembers', () => {
    const result = computeSurfaceDiff(
      published({ 'getUser@v1': v1, 'getUser@v2': v2 }, 1, 2),
      published({ 'getUser@v2': v2 }, 1, 2),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.equal(changeFor(result, 'getUser@v1')?.status, 'removed')
  })

  test('replacing a version without keeping the old one is major', () => {
    const result = computeSurfaceDiff(
      published({ getUser: v1 }, 1),
      published({ 'getUser@v2': v2 }, 1, 2),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.equal(changeFor(result, 'getUser')?.breaking, true)
  })

  const routed = (surfaceOf: Surface, pikkuFuncId: string) => ({
    ...surfaceOf,
    wirings: { http: { 'GET /user': { pikkuFuncId } } },
  })

  test('a route moved to a version its callers do not meet is major', () => {
    const result = computeSurfaceDiff(
      routed(published({ getUser: v1 }, 1), 'getUser'),
      routed(
        published({ 'getUser@v1': v1, 'getUser@v2': v2 }, 1, 2),
        'getUser@v2'
      ),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.match(
      changeFor(result, 'GET /user')?.reasons.join() ?? '',
      /now runs getUser@v2: input\.tenant/
    )
  })

  test('a route that stays on the old version, or moves to one that fits, is minor', () => {
    const fits = fn('getUser', 2, { input: 'ById' })
    for (const [next, target] of [
      [v2, 'getUser@v1'],
      [fits, 'getUser@v2'],
    ] as const) {
      const result = computeSurfaceDiff(
        routed(published({ getUser: v1 }, 1), 'getUser'),
        routed(
          published({ 'getUser@v1': v1, 'getUser@v2': next }, 1, 2),
          target
        ),
        'prod'
      )
      assert.equal(result.verdict, 'minor')
    }
  })

  test('pinning a version changes nothing, wired or not', () => {
    const result = computeSurfaceDiff(
      routed(published({ getUser: v1 }, 1), 'getUser'),
      routed(published({ 'getUser@v1': v1 }, 1), 'getUser@v1'),
      'prod'
    )
    assert.equal(result.verdict, 'patch')
  })

  test('changing the old contract while pinning it is still breaking', () => {
    const result = computeSurfaceDiff(
      published({ getUser: v1 }, 1),
      published(
        {
          'getUser@v1': fn('getUser', 1, { input: 'ByIdAndTenant' }),
          'getUser@v2': v2,
        },
        1,
        2
      ),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.ok(
      result.changes.some(
        (c) => c.id === 'getUser@v1' && c.status === 'modified' && c.breaking
      )
    )
  })
})

describe('computeSurfaceDiff — wirings', () => {
  const http = (entries: Record<string, unknown>) =>
    surface({ wirings: { http: entries } })

  test('a removed route is major even when the function survives', () => {
    const result = computeSurfaceDiff(
      http({ 'GET /users/:id': { pikkuFuncId: 'getUser' } }),
      http({}),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.equal(changeFor(result, 'GET /users/:id')?.kind, 'http')
  })

  test('an added route is minor', () => {
    const result = computeSurfaceDiff(
      http({}),
      http({ 'POST /users/:id/archive': { pikkuFuncId: 'archiveUser' } }),
      'prod'
    )
    assert.equal(result.verdict, 'minor')
  })

  test('a route that starts requiring auth is major', () => {
    const result = computeSurfaceDiff(
      http({ 'GET /public': { pikkuFuncId: 'f', auth: false } }),
      http({ 'GET /public': { pikkuFuncId: 'f', auth: true } }),
      'prod'
    )
    assert.equal(result.verdict, 'major')
    assert.match(
      changeFor(result, 'GET /public')?.reasons[0] ?? '',
      /requires authentication/
    )
  })

  test('another wiring change is compatible', () => {
    const result = computeSurfaceDiff(
      http({ 'GET /x': { pikkuFuncId: 'f', middleware: [] } }),
      http({ 'GET /x': { pikkuFuncId: 'f', middleware: ['rateLimit'] } }),
      'prod'
    )
    assert.equal(result.verdict, 'minor')
    assert.equal(changeFor(result, 'GET /x')?.breaking, false)
  })

  test('a different checkout path is not a change', () => {
    const result = computeSurfaceDiff(
      http({ 'GET /x': { pikkuFuncId: 'f', sourceFile: '/home/ci/app/x.ts' } }),
      http({
        'GET /x': { pikkuFuncId: 'f', sourceFile: '/Users/dev/app/x.ts' },
      }),
      'prod'
    )
    assert.deepEqual(result.changes, [])
  })
})

describe('computeSurfaceDiff — ordering', () => {
  test('breaking changes come first, then removals before additions', () => {
    const result = computeSurfaceDiff(
      surface({
        functions: { gone: fn('gone'), kept: fn('kept') },
        wirings: { http: { 'GET /gone': { pikkuFuncId: 'gone' } } },
      }),
      surface({
        functions: { kept: fn('kept'), fresh: fn('fresh') },
        wirings: { http: { 'GET /fresh': { pikkuFuncId: 'fresh' } } },
      }),
      'prod'
    )
    assert.deepEqual(
      result.changes.map((c) => [c.status, c.id]),
      [
        ['removed', 'gone'],
        ['removed', 'GET /gone'],
        ['added', 'fresh'],
        ['added', 'GET /fresh'],
      ]
    )
    assert.equal(result.summary.breaking, 2)
  })
})
