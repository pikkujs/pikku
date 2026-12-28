import { openFunctionSpan } from '../../../core/src/function/function-span.js'
import type { PikkuWire } from '@pikku/core/types'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { Logger } from '@pikku/core/services'
import { NOOP_TRACER } from '@pikku/core/trace'
import {
  decodeLogs,
  decodeMetrics,
  decodeTraces,
} from '../../../core/test/support/otlp-decoder.js'
import { createTrace, type TraceContext } from '@pikku/core/trace'
import { isLoopbackHost, parseOtlpEndpoint } from '@pikku/core/otlp'
import {
  createRuntimeTelemetry,
  parseOtlpHeaders,
} from '../src/runtime-telemetry.js'

const logger = (warnings: string[] = []): Logger => ({
  info() {},
  warn: (m: unknown) => void warnings.push(String(m)),
  error() {},
  debug() {},
  setLevel() {},
})

import { before, after, beforeEach } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'

const requests: {
  url: string
  body: Uint8Array
  headers: Record<string, unknown>
}[] = []
let endpoint: string
const server = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    requests.push({
      url: req.url!,
      headers: req.headers,
      body: Buffer.concat(chunks),
    })
    if (req.url === '/redirect') {
      res.writeHead(307, { location: endpoint + '/unexpected' })
    }
    res.end()
  })
})
before(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  endpoint =
    'http://127.0.0.1:' +
    (server.address() as { port: number }).port +
    '/v1/otlp'
})
beforeEach(() => {
  requests.length = 0
})
after(() => {
  server.close()
})

describe('loopback guard', () => {
  test('accepts only addresses that stay on this machine', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '127.255.0.9',
      '[::1]',
      'LOCALHOST',
    ]) {
      assert.equal(isLoopbackHost(host), true, host)
    }
    for (const host of [
      '0.0.0.0',
      '10.0.0.1',
      '192.168.1.5',
      '127.0.0.1.evil.com',
      'localhost.evil.com',
      'example.com',
      '[::]',
      '[::ffff:7f00:1]x',
      '300.0.0.1',
    ]) {
      assert.equal(isLoopbackHost(host), false, host)
    }
  })

  test('normalised spellings of 127.0.0.1 are still loopback', () => {
    for (const endpoint of [
      'http://127.1:4000/x',
      'http://2130706433/x',
      'http://0x7f.0.0.1/x',
    ]) {
      assert.doesNotThrow(() => parseOtlpEndpoint(endpoint, false), endpoint)
    }
  })

  test('refuses a remote endpoint unless allowed', () => {
    assert.throws(
      () => parseOtlpEndpoint('https://otel.example.com/v1/otlp', false),
      /not a loopback/
    )
    assert.throws(
      () => parseOtlpEndpoint('http://user@127.0.0.1.evil.com/', false),
      /not a loopback/
    )
    assert.equal(
      parseOtlpEndpoint('https://otel.example.com/x', true).hostname,
      'otel.example.com'
    )
  })

  test('refuses non-http schemes and garbage', () => {
    assert.throws(
      () => parseOtlpEndpoint('file:///etc/passwd', true),
      /http or https/
    )
    assert.throws(() => parseOtlpEndpoint('not a url', true), /valid URL/)
    for (const endpoint of [
      'http://127.0.0.1:4000/v1/otlp?api_key=hunter2',
      'http://127.0.0.1:4000/v1/otlp#frag',
      'http://127.0.0.1:4000/v1/otlp?',
      'http://127.0.0.1:4000/v1/otlp#',
    ]) {
      assert.throws(
        () => parseOtlpEndpoint(endpoint, false),
        (error: Error) =>
          /query string or fragment/.test(error.message) &&
          !error.message.includes('hunter2')
      )
    }
  })
})

describe('parseOtlpHeaders', () => {
  test('parses percent-encoded k=v pairs', () => {
    assert.deepEqual(
      parseOtlpHeaders(
        'x-greptime-db-name=pikku,authorization=Basic%20YTpi,x=a%3Db%2Cc'
      ),
      { 'x-greptime-db-name': 'pikku', authorization: 'Basic YTpi', x: 'a=b,c' }
    )
    assert.deepEqual(parseOtlpHeaders(undefined), {})
    assert.deepEqual(parseOtlpHeaders(' '), {})
  })

  test('refuses a malformed entry rather than dropping it', () => {
    assert.throws(() => parseOtlpHeaders('novalue'), /name=value/)
    assert.throws(() => parseOtlpHeaders('bad name=1'), /name=value/)
    assert.throws(() => parseOtlpHeaders('a=%zz'), /percent-encoding/)
    assert.throws(() => parseOtlpHeaders('a=x%0d%0ainjected: 1'), /line break/)
  })
})

describe('createRuntimeTelemetry', () => {
  const options = (extra: object = {}) => ({
    logger: logger(),
    serviceName: 'pkg-name',
    version: '9.9.9',
    ...extra,
  })

  test('PIKKU_TELEMETRY=0 turns everything off even with an endpoint', () => {
    const telemetry = createRuntimeTelemetry(
      {
        PIKKU_OTLP_ENDPOINT: endpoint,
        PIKKU_TELEMETRY: '0',
      },
      options()
    )
    assert.equal(telemetry.enabled, false)
    assert.equal(telemetry.tracer, NOOP_TRACER)
  })

  test('PIKKU_TELEMETRY 0, false and off in any case or padding are off', () => {
    for (const value of ['0', 'false', 'FALSE', ' off ', 'Off']) {
      const telemetry = createRuntimeTelemetry(
        {
          PIKKU_OTLP_ENDPOINT: endpoint,
          PIKKU_TELEMETRY: value,
        },
        options()
      )
      assert.equal(telemetry.enabled, false, value)
    }
  })

  test('a non-loopback endpoint throws at boot unless PIKKU_OTLP_ALLOW_REMOTE=1', async () => {
    const env = {
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://otel.example.com/api/org',
    }
    assert.throws(
      () => createRuntimeTelemetry(env, options()),
      /not a loopback/
    )
    const telemetry = createRuntimeTelemetry(
      { ...env, PIKKU_OTLP_ALLOW_REMOTE: '1' },
      options()
    )
    assert.equal(telemetry.enabled, true)
    await telemetry.close()
  })

  test('SDK exporters never forward credentials or data to a redirect target', async () => {
    const url = new URL('/redirect', endpoint).href
    const runtime = createRuntimeTelemetry(
      {
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: url,
        OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: url,
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: url,
        OTEL_EXPORTER_OTLP_HEADERS: 'x-test=local',
      },
      options()
    )
    runtime.tracer.startSpan('redirect', createTrace()).end()
    runtime.logger.warn('redirect')
    await runtime.close()
    assert.equal(requests.length, 3)
    assert.ok(
      requests.every(
        (r) => r.url === '/redirect' && r.headers['x-test'] === 'local'
      )
    )
  })

  test('live runs receive both span phases without an OTLP destination', async () => {
    const events: string[] = []
    const telemetry = createRuntimeTelemetry(
      {},
      {
        ...options(),
        publishRuns: (_, batch) => {
          for (const event of batch.events) events.push(event.type)
        },
      }
    )
    const trace = createTrace()
    const span = telemetry.tracer.startSpan('live', trace)
    assert.equal(
      telemetry.otlpLive?.snapshot().open[0]?.rootSpanId,
      trace.spanId
    )
    span.end({ code: 'ok' })
    await telemetry.flush()
    assert.equal(
      telemetry.otlpLive?.snapshot().recent[0]?.rootSpanId,
      trace.spanId
    )
    assert.ok(events.includes('run.started'))
    assert.ok(events.includes('run.finished'))
    await telemetry.close()
    assert.equal(telemetry.otlpLive?.closed, true)
    assert.equal(requests.length, 0)
  })

  test('SDK processors report queue drops through the configured metric reader', async () => {
    const telemetry = createRuntimeTelemetry(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
        OTEL_BSP_MAX_QUEUE_SIZE: '1',
        OTEL_BSP_MAX_EXPORT_BATCH_SIZE: '1',
        OTEL_BLRP_MAX_QUEUE_SIZE: '1',
        OTEL_BLRP_MAX_EXPORT_BATCH_SIZE: '1',
      },
      options()
    )
    for (let i = 0; i < 10; i++) {
      telemetry.tracer.startSpan('s', createTrace()).end()
      telemetry.logger.warn('log')
    }
    await telemetry.close()
    const metrics = requests
      .filter((r) => r.url.endsWith('/metrics'))
      .flatMap((r) => decodeMetrics(r.body).items)
    for (const name of [
      'otel.sdk.processor.log.processed',
      'otel.sdk.processor.span.processed',
    ]) {
      const dropped = metrics
        .find((m) => m.name === name)
        ?.points.find(
          (p) => p.attributes['error.type']?.string === 'queue_full'
        )
      assert.ok(dropped && Number(dropped.value) > 0, name)
    }
  })

  test('PIKKU_OTLP_{TRACES,LOGS,METRICS}_HEADERS apply to their own signal only', async () => {
    const telemetry = createRuntimeTelemetry(
      {
        PIKKU_OTLP_ENDPOINT: endpoint,
        PIKKU_OTLP_HEADERS: 'x-db=pikku',
        PIKKU_OTLP_TRACES_HEADERS: 'x-greptime-pipeline-name=greptime_trace_v1',
        PIKKU_OTLP_LOGS_HEADERS: 'x-only=logs',
      },
      options()
    )
    telemetry.tracer.startSpan('s', createTrace()).end()
    telemetry.logger.warn('hello')
    await telemetry.flush()
    await telemetry.close()
    const at = (suffix: string) => requests.find((r) => r.url.endsWith(suffix))!
    assert.equal(
      at('/v1/traces').headers['x-greptime-pipeline-name'],
      'greptime_trace_v1'
    )
    assert.equal(at('/v1/traces').headers['x-only'], undefined)
    assert.equal(at('/v1/logs').headers['x-only'], 'logs')
    assert.equal(at('/v1/logs').headers['x-greptime-pipeline-name'], undefined)
    assert.equal(at('/v1/logs').headers['x-db'], 'pikku')
  })

  test('a malformed per-signal header names its own variable', () => {
    assert.throws(
      () =>
        createRuntimeTelemetry(
          {
            PIKKU_OTLP_ENDPOINT: endpoint,
            PIKKU_OTLP_LOGS_HEADERS: 'broken',
          },
          options()
        ),
      /PIKKU_OTLP_LOGS_HEADERS/
    )
  })

  test('credentials in the endpoint are refused without echoing the URL', () => {
    assert.throws(
      () => parseOtlpEndpoint('http://user:pw-sentinel@127.0.0.1:4000/', false),
      (error: Error) =>
        /credentials/.test(error.message) &&
        !/pw-sentinel|user/.test(error.message)
    )
  })

  test('PIKKU_OTLP_ALLOW_REMOTE=1 still requires https off the machine', () => {
    assert.throws(
      () => parseOtlpEndpoint('http://otel.example.com/', true),
      /https/
    )
    assert.equal(
      parseOtlpEndpoint('https://otel.example.com/', true).protocol,
      'https:'
    )
    assert.equal(
      parseOtlpEndpoint('http://127.0.0.1:4000/', true).protocol,
      'http:'
    )
  })

  test('sends spans and logs with the resource, headers and service name from env', async () => {
    const telemetry = createRuntimeTelemetry(
      {
        PIKKU_OTLP_ENDPOINT: endpoint,
        PIKKU_OTLP_HEADERS:
          'x-greptime-db-name=pikku,x-greptime-pipeline-name=greptime_trace_v1',
        PIKKU_PROJECT: 'invoices',
        PIKKU_STAGE: 'develop',
        PIKKU_OTLP_LOG_LEVEL: 'warn',
      },
      options()
    )
    assert.equal(telemetry.enabled, true)
    telemetry.tracer.startSpan('fn', createTrace()).end({ code: 'ok' })
    telemetry.logger.info('below the floor')
    telemetry.logger.warn('over the floor')
    await telemetry.flush()
    await telemetry.close()

    const traces = requests.find((r) => r.url.endsWith('/v1/otlp/v1/traces'))!
    assert.equal(
      traces.headers['x-greptime-pipeline-name'],
      'greptime_trace_v1'
    )
    const { resource } = decodeTraces(traces.body)
    assert.deepEqual(resource['service.name'], { string: 'invoices' })
    assert.deepEqual(resource['service.version'], { string: '9.9.9' })
    assert.deepEqual(resource['pikku.project'], { string: 'invoices' })
    assert.deepEqual(resource['pikku.stage'], { string: 'develop' })
    assert.deepEqual(resource['deployment.environment.name'], {
      string: 'develop',
    })

    const logs = decodeLogs(
      requests.find((r) => r.url.endsWith('/v1/logs'))!.body
    )
    assert.deepEqual(
      logs.items.map((l) => l.body),
      [{ string: 'over the floor' }]
    )
  })

  test("a log written inside a function span carries that span's function and wire; one outside carries none", async () => {
    let current: TraceContext | undefined
    const telemetry = createRuntimeTelemetry(
      { PIKKU_OTLP_ENDPOINT: endpoint },
      options({
        contextStorage: {
          run: (context: TraceContext, fn: () => unknown) => {
            const before = current
            current = context
            try {
              return fn()
            } finally {
              current = before
            }
          },
          get: () => current,
        },
      })
    )
    const span = telemetry.tracer.startSpan('invoices', createTrace(), {
      attributes: {
        'pikku.function.id': 'invoices',
        'pikku.wire.type': 'http',
        'http.route': '/invoices',
      },
    })
    ;(
      telemetry.tracer as unknown as {
        runInSpan: (s: typeof span, fn: () => void) => void
      }
    ).runInSpan(span, () => telemetry.logger.info('inside'))
    span.setAttribute('pikku.org.id', 'late')
    telemetry.logger.info('outside')
    await telemetry.flush()
    await telemetry.close()
    const logs = decodeLogs(
      requests.find((r) => r.url.endsWith('/v1/logs'))!.body
    ).items
    const inside = logs.find(
      (l) => (l.body as { string: string }).string === 'inside'
    )!
    const outside = logs.find(
      (l) => (l.body as { string: string }).string === 'outside'
    )!
    assert.deepEqual(inside.attributes['pikku.function.id'], {
      string: 'invoices',
    })
    assert.deepEqual(inside.attributes['pikku.wire.type'], { string: 'http' })
    assert.equal(inside.attributes['http.route'], undefined)
    assert.equal(outside.attributes['pikku.function.id'], undefined)
  })

  test('a span and a log inside it carry pikku.impersonated as a bool and who by', async () => {
    let current: TraceContext | undefined
    const telemetry = createRuntimeTelemetry(
      { PIKKU_OTLP_ENDPOINT: endpoint },
      options({
        contextStorage: {
          run: (context: TraceContext, fn: () => unknown) => {
            const before = current
            current = context
            try {
              return fn()
            } finally {
              current = before
            }
          },
          get: () => current,
        },
      })
    )
    const span = telemetry.tracer.startSpan('acting', createTrace(), {
      attributes: {
        'pikku.function.id': 'acting',
        'pikku.impersonated': true,
        'pikku.impersonator.id': 'u_admin',
      },
    })
    ;(
      telemetry.tracer as unknown as {
        runInSpan: (s: typeof span, fn: () => void) => void
      }
    ).runInSpan(span, () => telemetry.logger.info('inside'))
    span.end()
    await telemetry.flush()
    await telemetry.close()
    const logs = decodeLogs(
      requests.find((r) => r.url.endsWith('/v1/logs'))!.body
    ).items
    const spans = decodeTraces(
      requests.find((r) => r.url.endsWith('/v1/traces'))!.body
    ).items
    for (const { attributes } of [logs[0]!, spans[0]!]) {
      assert.deepEqual(attributes['pikku.impersonated'], { bool: true })
      assert.deepEqual(attributes['pikku.impersonator.id'], {
        string: 'u_admin',
      })
    }
  })

  test('sequences only terminal HTTP roots in completion order for a managed boot', async () => {
    const telemetry = createRuntimeTelemetry(
      {
        PIKKU_OTLP_ENDPOINT: endpoint,
        PIKKU_OTLP_OUTCOME_PRODUCER: 'boot-1',
      },
      options()
    )
    const http = (status: number, root = true) =>
      telemetry.tracer.startSpan('checkout', createTrace(), {
        attributes: {
          'pikku.wire.type': 'http',
          'pikku.trace.root': root,
          'http.response.status_code': status,
        },
      })
    const first = http(500)
    http(404).end()
    http(200, false).end()
    first.end()
    first.end()
    http(200).end()
    openFunctionSpan(
      telemetry.tracer,
      logger(),
      { trace: { ...createTrace(), sampled: false } } as PikkuWire,
      'http',
      () => ({ 'pikku.trace.root': true }),
      undefined,
      true
    )
    http(200).end()
    await telemetry.close()
    const rows = decodeTraces(
      requests.find((r) => r.url.endsWith('/traces'))!.body
    ).items
    assert.deepEqual(
      rows.map(({ attributes: a }) => a['pikku.outcome.sequence']),
      [{ int: 1n }, undefined, { int: 2n }, { int: 3n }, undefined]
    )
    assert.deepEqual(rows[0]!.attributes['pikku.outcome.producer'], {
      string: 'boot-1',
    })
  })

  test('service name falls back to the explicit override, then project, then the package', async () => {
    const name = async (env: Record<string, string>) => {
      requests.length = 0
      const telemetry = createRuntimeTelemetry(
        { PIKKU_OTLP_ENDPOINT: endpoint, ...env },
        options()
      )
      telemetry.tracer.startSpan('f', createTrace()).end({ code: 'ok' })
      await telemetry.close()
      return decodeTraces(requests.find((r) => r.url.endsWith('/traces'))!.body)
        .resource['service.name']
    }
    assert.deepEqual(
      await name({ OTEL_SERVICE_NAME: 'explicit', PIKKU_PROJECT: 'p' }),
      { string: 'explicit' }
    )
    assert.deepEqual(await name({ PIKKU_PROJECT: 'p' }), { string: 'p' })
    assert.deepEqual(await name({}), { string: 'pkg-name' })
  })

  test('an unknown log level warns and falls back to info', async () => {
    const warnings: string[] = []
    const telemetry = createRuntimeTelemetry(
      {
        PIKKU_OTLP_ENDPOINT: endpoint,
        PIKKU_OTLP_LOG_LEVEL: 'loud',
      },
      { logger: logger(warnings), serviceName: 'x' }
    )
    await telemetry.close()
    assert.match(warnings[0]!, /not a log level/)
    await telemetry.close()
  })

  test('PIKKU_OTLP_SQL_TEXT=1 is surfaced for the Kysely plugin', async () => {
    const base = { PIKKU_OTLP_ENDPOINT: endpoint }
    const off = createRuntimeTelemetry(base, options())
    const on = createRuntimeTelemetry(
      { ...base, PIKKU_OTLP_SQL_TEXT: '1' },
      options()
    )
    assert.equal(off.recordSqlText, false)
    assert.equal(on.recordSqlText, true)
    await Promise.all([off.close(), on.close()])
  })
})
