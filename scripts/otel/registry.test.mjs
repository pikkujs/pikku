import assert from 'node:assert/strict'
import { test } from 'node:test'
import { selectAttributes } from './registry.mjs'

const resolved = (...attributes) => ({
  file_format: 'resolved/2.0',
  attribute_catalog: [...attributes, { key: 'http.route', type: 'int' }],
  registry: { attributes: attributes.map((_, index) => index) },
})

const base = resolved(
  { key: 'http.route', type: 'string' },
  { key: 'http.request.method', type: { members: [{ value: 'GET' }] } },
  { key: 'gen_ai.request.model', type: 'int', deprecated: {} },
  { key: 'url.full', type: 'string' },
  { key: 'exception.type', type: 'string' }
)
const ai = resolved({ key: 'gen_ai.request.model', type: 'string' })
const model = {
  groups: [{ attributes: [{ id: 'pikku.trace.root', type: 'boolean' }] }],
}
const select = (spans, registry = base, events = []) =>
  selectAttributes({ spans, events }, registry, ai, model)

test('only approved keys are exported and signal refinements do not override the registry', () => {
  const { spans, events, httpMethods } = select(
    [
      'http.route',
      'http.request.method',
      'pikku.trace.root',
      'gen_ai.request.model',
    ],
    base,
    ['exception.type']
  )
  assert.deepEqual(spans, {
    'http.route': 'string',
    'http.request.method': 'string',
    'pikku.trace.root': 'bool',
    'gen_ai.request.model': 'string',
  })
  assert.deepEqual(events, { 'exception.type': 'string' })
  assert.deepEqual(httpMethods, ['GET'])
})

test('unknown, deprecated, duplicated and unsupported attributes stop generation', () => {
  assert.throws(() => select(['user.missing']), /Unknown/)
  assert.throws(() => select(['http.route', 'http.route']), /Duplicate/)
  assert.throws(
    () =>
      select(
        ['http.route'],
        resolved({ key: 'http.route', type: 'string', deprecated: {} })
      ),
    /deprecation/
  )
  assert.throws(
    () =>
      select(['http.route'], resolved({ key: 'http.route', type: 'string[]' })),
    /Unsupported/
  )
  assert.throws(() => select([], base, ['pikku.trace.root']), /Unsupported/)
  assert.throws(
    () =>
      selectAttributes({ spans: [], events: [] }, base, ai, {
        groups: [{ attributes: [{ id: 'http.route', type: 'string' }] }],
      }),
    /pikku/
  )
})

test('reports the existing deviations and refuses new ones in the same family', () => {
  const { spans, deviations } = selectAttributes(
    { spans: ['db.system', 'gen_ai.response.finish_reasons'], events: [] },
    resolved({
      key: 'db.system',
      type: 'string',
      deprecated: { note: 'Use db.system.name' },
    }),
    resolved({ key: 'gen_ai.response.finish_reasons', type: 'string[]' }),
    model
  )
  assert.equal(spans['gen_ai.response.finish_reasons'], 'string')
  assert.equal(deviations.length, 2)
  assert.match(deviations[0], /db.system.name/)
  assert.throws(
    () => select(['db.system'], resolved({ key: 'db.system', type: 'string' })),
    /deprecation/
  )
  assert.throws(
    () =>
      select(
        ['db.other'],
        resolved({ key: 'db.other', type: 'string', deprecated: {} })
      ),
    /deprecation/
  )
})
