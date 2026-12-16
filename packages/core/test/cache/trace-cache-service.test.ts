import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { InMemoryCacheService } from '../../src/cache/in-memory-cache-service.js'
import { traceCacheService } from '../../src/function/trace-cache-service.js'
import { ScopedCacheService } from '../../src/services/scoped-cache-service.js'
import { TypedCacheService } from '../../src/services/typed-cache-service.js'
import { createTrace } from '../../src/trace.js'
import { RecordingTracer } from '../support/recording-tracer.js'

const logger = { info() {}, warn() {}, error() {}, debug() {}, setLevel() {} }
const context = () => ({ tracer: new RecordingTracer(), logger })
const schema: StandardSchemaV1 = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) =>
      typeof value === 'string'
        ? { value }
        : { issues: [{ message: 'expected text' }] },
  },
}
const meta = { totals: { ttl: 300, schema: () => schema } }

test('a raw cache records falsey hits, writes and deletes without exporting keys or values', async () => {
  const tracing = context()
  const trace = createTrace()
  const cache = traceCacheService(
    new InMemoryCacheService(),
    { trace },
    tracing
  )
  for (const value of [false, null, '', 0, 'private-value']) {
    await cache.set('private-key', value, { ttl: 60 })
    assert.equal(await cache.get('private-key'), value)
    await cache.del('private-key')
    assert.equal(await cache.get('private-key'), undefined)
  }
  const spans = tracing.tracer.spans
  assert.equal(spans.length, 20)
  spans.forEach((s, i) => {
    assert.equal(s.parentSpanId, trace.spanId)
    assert.equal(s.kind, 'client')
    const op = ['set', 'get', 'del', 'get'][i % 4]
    assert.equal(s.name, 'cache.' + op)
    assert.deepEqual(s.attributes, {
      'pikku.cache.operation': op,
      ...(op === 'get' && { 'pikku.cache.hit': i % 4 === 1 }),
      ...(op === 'set' && { 'pikku.cache.ttl': 60 }),
    })
  })
})

test('wrapping a traced backend or typed cache counts exactly one read after validation', async () => {
  const raw = new InMemoryCacheService()
  const scoped = new ScopedCacheService(raw, 'store')
  const tracing = context()
  await raw.set('store:totals:one', 42, { ttl: 60 })
  const wire = { trace: createTrace() }
  const traced = traceCacheService(scoped, wire, tracing)
  const cache = new TypedCacheService(new TypedCacheService(traced, meta), meta)
  assert.equal(await cache.get('totals', 'one'), undefined)
  await cache.set('totals', 'one', 'value')
  assert.equal(await raw.get('store:totals:one'), 'value')
  assert.equal(await cache.get('totals', 'one'), 'value')
  assert.deepEqual(
    tracing.tracer.spans.map((s) => s.attributes),
    [
      {
        'pikku.cache.operation': 'get',
        'pikku.cache.prefix': 'totals',
        'pikku.cache.hit': false,
      },
      {
        'pikku.cache.operation': 'set',
        'pikku.cache.prefix': 'totals',
        'pikku.cache.ttl': 300,
      },
      {
        'pikku.cache.operation': 'get',
        'pikku.cache.prefix': 'totals',
        'pikku.cache.hit': true,
      },
    ]
  )
})

test('a failed read rethrows the provider error, with neither a hit flag nor private details', async () => {
  const tracing = context()
  const failure = new Error('private-key')
  class Broken extends InMemoryCacheService {
    override async get(): Promise<never> {
      throw failure
    }
  }
  const cache = traceCacheService(
    new TypedCacheService(new Broken(), meta),
    { trace: createTrace() },
    tracing
  )
  await assert.rejects(
    cache.get('totals', 'private-key'),
    (err) => err === failure
  )
  await assert.rejects(cache.get('private-prefix', 'private-key'))
  const [failed, unknown] = tracing.tracer.spans
  assert.equal(failed!.status.code, 'error')
  assert.equal(failed!.attributes['pikku.cache.hit'], undefined)
  assert.equal(unknown!.attributes['pikku.cache.prefix'], undefined)
  assert.doesNotMatch(
    JSON.stringify(tracing.tracer.spans, (_, v) =>
      typeof v === 'bigint' ? String(v) : v
    ),
    /private-/
  )
})

test('a singleton carries no trace state between concurrent invocations', async () => {
  const cache = new TypedCacheService(new InMemoryCacheService(), meta)
  const tracing = context()
  const wires = [{ trace: createTrace() }, { trace: createTrace() }]
  await Promise.all(
    wires.map((wire) =>
      traceCacheService(cache, wire, tracing).get('totals', 'one')
    )
  )
  await cache.get('totals', 'one')
  assert.deepEqual(
    tracing.tracer.spans.map((s) => s.parentSpanId).sort(),
    wires.map((w) => w.trace.spanId).sort()
  )
  assert.equal(traceCacheService(cache, wires[0]!, {}), cache)
})

test('a provider with frozen own methods can still be traced', async () => {
  const raw = Object.freeze({
    get: async (_key: string) => false,
    set: async () => {},
    del: async () => {},
  })
  const tracing = context()
  assert.equal(
    await traceCacheService(raw, { trace: createTrace() }, tracing).get('key'),
    false
  )
  assert.equal(tracing.tracer.spans[0]!.attributes['pikku.cache.hit'], true)
})

test('read-only methods on an extensible provider retain their receiver and remain callable', async () => {
  class Provider extends InMemoryCacheService {
    #id = 'example'
    id() {
      return this.#id
    }
  }
  const provider = new Provider()
  for (const name of ['get', 'set', 'del', 'id'] as const) {
    Object.defineProperty(provider, name, { value: provider[name] })
  }
  assert.equal(Object.isExtensible(provider), true)
  const tracing = context()
  const cache = traceCacheService(provider, { trace: createTrace() }, tracing)
  const { get, set, del, id } = cache
  await set('one', false, { ttl: 60 })
  assert.equal(await get('one'), false)
  await del('one')
  assert.equal(await provider.get('one'), undefined)
  assert.equal(id(), 'example')
  assert.deepEqual(
    tracing.tracer.spans.map((s) => s.name),
    ['cache.set', 'cache.get', 'cache.del']
  )
})

test('an unsampled cache read still returns the value without a span', async () => {
  const provider = new InMemoryCacheService()
  await provider.set('one', 0, { ttl: 60 })
  const tracing = context()
  const cache = traceCacheService(
    provider,
    { trace: { ...createTrace(), sampled: false } },
    tracing
  )
  assert.equal(await cache.get('one'), 0)
  assert.equal(tracing.tracer.spans.length, 0)
})
