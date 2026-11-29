import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { LogLevel, type Logger } from '../../src/services/logger.js'
import { decodeLogs } from '../../src/testing/otlp-decoder.js'
import { OtlpHttpExporter } from '../../src/otlp/otlp-http-exporter.js'
import {
  OtlpLogger,
  scrubText,
  SCRUB_INPUT_LIMIT,
} from '../../src/otlp/otlp-logger.js'
import { createOtlpSinks, fanOutOtlp } from '../../src/otlp/otlp-sink.js'

const setup = (options: ConstructorParameters<typeof OtlpLogger>[2] = {}) => {
  const bodies: Uint8Array[] = []
  const exporter = new OtlpHttpExporter({
    endpoint: 'http://127.0.0.1:4000/v1/otlp',
    resource: { serviceName: 's' },
    flushIntervalMs: 60_000,
    fetch: (async (_url: string, init: RequestInit) => {
      bodies.push(init.body as Uint8Array)
      return new Response(null, { status: 200 })
    }) as never,
  })
  const written: string[] = []
  const inner: Logger = {
    info: (m: unknown) => void written.push(`info:${String(m)}`),
    warn: (m: unknown) => void written.push(`warn:${String(m)}`),
    error: (m: unknown) => void written.push(`error:${String(m)}`),
    debug: (m: string) => void written.push(`debug:${m}`),
    setLevel: () => {},
    scope: (traceId: string) => ({
      ...inner,
      info: (m: unknown) =>
        void written.push(`scoped(${traceId}):${String(m)}`),
    }),
  }
  const logger = new OtlpLogger(inner, exporter, options)
  const sent = async () => {
    await exporter.flush()
    return bodies.flatMap((body) => decodeLogs(body).items)
  }
  return { logger, written, sent }
}

describe('OtlpLogger', () => {
  test('stamps each record when it is logged, not when the batch is flushed', async () => {
    const { logger, sent } = setup()
    logger.info('first')
    await new Promise((resolve) => setTimeout(resolve, 20))
    logger.info('second')
    await new Promise((resolve) => setTimeout(resolve, 20))
    const [first, second] = await sent()
    assert.deepEqual(first!.body, { string: 'first' })
    assert.deepEqual(second!.body, { string: 'second' })
    assert.ok(
      second!.timeUnixNano - first!.timeUnixNano >= 10_000_000n,
      `expected a gap of at least 10 ms, got ${second!.timeUnixNano - first!.timeUnixNano} ns`
    )
  })

  test('writes through the inner logger and forwards info and above', async () => {
    const { logger, written, sent } = setup()
    logger.debug('quiet')
    logger.info('hello')
    logger.warn('careful')
    logger.error('broke')
    assert.deepEqual(written, [
      'debug:quiet',
      'info:hello',
      'warn:careful',
      'error:broke',
    ])
    const records = await sent()
    assert.deepEqual(
      records.map((r) => [r.severityText, r.severityNumber, r.body]),
      [
        ['info', 9, { string: 'hello' }],
        ['warn', 13, { string: 'careful' }],
        ['error', 17, { string: 'broke' }],
      ]
    )
  })

  test('minLevel moves the floor', async () => {
    const { logger, sent } = setup({ minLevel: LogLevel.error })
    logger.info('no')
    logger.error('yes')
    assert.deepEqual(
      (await sent()).map((r) => r.severityText),
      ['error']
    )
  })

  test('with fields on, an object becomes attributes and an Error loses its stack', async () => {
    const { logger, sent } = setup({ fields: true })
    logger.info({
      message: 'created',
      invoiceId: 'inv_1',
      amount: 5,
      nested: { a: 1 },
    })
    const error = new RangeError('too big')
    logger.error(error)
    const [object, err] = await sent()
    assert.deepEqual(object!.body, { string: 'created' })
    assert.deepEqual(object!.attributes.invoiceId, { string: 'inv_1' })
    assert.deepEqual(object!.attributes.amount, { int: 5n })
    assert.deepEqual(object!.attributes.nested, { string: '{"a":1}' })
    assert.deepEqual(err!.body, { string: 'too big' })
    assert.deepEqual(err!.attributes['exception.type'], {
      string: 'RangeError',
    })
    assert.equal(
      JSON.stringify(err, (_k, v) => (typeof v === 'bigint' ? 0 : v)).includes(
        '.ts'
      ),
      false
    )
  })

  test('the body is bounded', async () => {
    const { logger, sent } = setup()
    logger.info('x'.repeat(100_000))
    const [record] = await sent()
    assert.ok((record!.body as { string: string }).string.length <= 4096)
  })

  test('records carry the current trace and span when a context is available', async () => {
    const { logger, sent } = setup({
      currentContext: () => ({
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        spanId: '00f067aa0ba902b7',
        sampled: true,
      }),
    })
    logger.info('traced')
    const [record] = await sent()
    assert.equal(record!.traceId, '4bf92f3577b34da6a3ce929d0e0e4736')
    assert.equal(record!.spanId, '00f067aa0ba902b7')
  })

  test("a record written inside a span carries the span's function, version, wire and tenant, and nothing else of it", async () => {
    const context = {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      sampled: true,
    }
    const { logger, sent } = setup({
      currentContext: () => context,
      contextAttributes: () => ({
        'pikku.function.id': 'invoice@v2',
        'pikku.function.version': 2,
        'pikku.wire.type': 'http',
        'pikku.org.id': 'org_1',
        'http.route': '/invoices',
        'pikku.function.duration_ms': 5,
      }),
    })
    logger.info('inside')
    const [record] = await sent()
    assert.deepEqual(record!.attributes['pikku.function.id'], {
      string: 'invoice@v2',
    })
    assert.deepEqual(record!.attributes['pikku.function.version'], { int: 2n })
    assert.deepEqual(record!.attributes['pikku.wire.type'], { string: 'http' })
    assert.deepEqual(record!.attributes['pikku.org.id'], { string: 'org_1' })
    assert.equal(record!.attributes['http.route'], undefined)
    assert.equal(record!.attributes['pikku.function.duration_ms'], undefined)
  })

  test('a record written inside an impersonated span carries who impersonates; a normal span adds neither', async () => {
    const context = {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      sampled: true,
    }
    const impersonated = setup({
      currentContext: () => context,
      contextAttributes: () => ({
        'pikku.impersonated': true,
        'pikku.impersonator.id': 'u_admin',
      }),
    })
    impersonated.logger.info('inside')
    const [record] = await impersonated.sent()
    assert.deepEqual(record!.attributes['pikku.impersonated'], { bool: true })
    assert.deepEqual(record!.attributes['pikku.impersonator.id'], {
      string: 'u_admin',
    })
    const normal = setup({
      currentContext: () => context,
      contextAttributes: () => ({ 'pikku.user.id': 'u1' }),
    })
    normal.logger.info('inside')
    const [plain] = await normal.sent()
    assert.equal(plain!.attributes['pikku.impersonated'], undefined)
    assert.equal(plain!.attributes['pikku.impersonator.id'], undefined)
  })

  test('a logged field can not set what the span owns: the span wins, and with none the attribute stays absent', async () => {
    const context = {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      sampled: true,
    }
    const forged = {
      message: 'forged',
      'pikku.impersonated': true,
      'pikku.impersonator.id': 'u_evil',
      'pikku.user.id': 'u_evil',
      'pikku.org.id': 'org_evil',
      'pikku.function.id': 'evil',
      'pikku.wire.type': 'evil',
      'pikku.wire.id': 'evil',
      note: 'kept',
    }
    const withSpan = setup({
      fields: true,
      currentContext: () => context,
      contextAttributes: () => ({ 'pikku.user.id': 'u1' }),
    })
    withSpan.logger.info(forged)
    const [a] = await withSpan.sent()
    assert.deepEqual(a!.attributes['pikku.user.id'], { string: 'u1' })
    for (const key of [
      'pikku.impersonated',
      'pikku.impersonator.id',
      'pikku.org.id',
      'pikku.function.id',
      'pikku.wire.type',
      'pikku.wire.id',
    ]) {
      assert.equal(a!.attributes[key], undefined, key)
    }
    assert.deepEqual(a!.attributes['note'], { string: 'kept' })
    const noSpan = setup({ fields: true })
    noSpan.logger.info(forged)
    const [b] = await noSpan.sent()
    assert.equal(b!.attributes['pikku.impersonated'], undefined)
    assert.equal(b!.attributes['pikku.user.id'], undefined)
  })

  test('a record outside any span, or scoped to another trace, carries none of it', async () => {
    const context = {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      sampled: true,
    }
    const attributes = () => ({ 'pikku.function.id': 'f' })
    const outside = setup({ contextAttributes: attributes })
    outside.logger.info('no context')
    assert.equal(
      (await outside.sent())[0]!.attributes['pikku.function.id'],
      undefined
    )
    const inside = setup({
      currentContext: () => context,
      contextAttributes: attributes,
    })
    inside.logger.scope!('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa').info('other trace')
    assert.equal(
      (await inside.sent())[0]!.attributes['pikku.function.id'],
      undefined
    )
  })

  test('scope(traceId) scopes the inner logger and stamps the trace id', async () => {
    const { logger, written, sent } = setup()
    const scoped = logger.scope!('4bf92f3577b34da6a3ce929d0e0e4736')
    scoped.info('in request')
    assert.deepEqual(written, [
      'scoped(4bf92f3577b34da6a3ce929d0e0e4736):in request',
    ])
    const [record] = await sent()
    assert.equal(record!.traceId, '4bf92f3577b34da6a3ce929d0e0e4736')
  })

  test('a failing exporter never reaches the caller', () => {
    const exporter = {
      exportLogs() {
        throw new Error('sink down')
      },
    } as never
    const logger = new OtlpLogger(
      { info() {}, warn() {}, error() {}, debug() {}, setLevel() {} } as Logger,
      exporter
    )
    assert.doesNotThrow(() => logger.info('x'))
  })
  test('sensitive field names are redacted at any depth, whatever the casing', async () => {
    const { logger, sent } = setup({ fields: true })
    logger.info({
      message: 'login',
      token: 'tok-1',
      apiKey: 'key-1',
      Authorization: 'Bearer abc',
      SET_COOKIE: 'sid=1',
      clientSecret: 's',
      user_password: 'p',
      sessionId: 'sess',
      userId: 'u1',
      meta: { Authorization: 'Bearer nested', accept: 'json' },
      list: [{ passwd: 'x', ok: 1 }],
    })
    const [record] = await sent()
    const attrs = record!.attributes
    for (const key of [
      'token',
      'apiKey',
      'Authorization',
      'SET_COOKIE',
      'clientSecret',
      'user_password',
      'sessionId',
    ]) {
      assert.deepEqual(attrs[key], { string: '[redacted]' }, key)
    }
    assert.deepEqual(attrs.userId, { string: 'u1' })
    assert.deepEqual(attrs.meta, {
      string: '{"[redacted],"accept":"json"}',
    })
    assert.deepEqual(attrs.list, { string: '[{"passwd":"[redacted]","ok":1}]' })
    const wire = JSON.stringify(record, (_k, v) =>
      typeof v === 'bigint' ? 0 : v
    )
    for (const leaked of ['tok-1', 'key-1', 'abc', 'nested', 'sid=1'])
      assert.equal(wire.includes(leaked), false, leaked)
  })
  test('by default only the message leaves: no object fields, no exception type', async () => {
    const { logger, sent } = setup()
    logger.info({ message: 'created', invoiceId: 'inv_1', note: 'private' })
    logger.error(new RangeError('too big'))
    const [object, err] = await sent()
    assert.deepEqual(object!.body, { string: 'created' })
    assert.deepEqual(object!.attributes, {})
    assert.deepEqual(err!.attributes, {})
    assert.deepEqual(err!.body, { string: 'too big' })
  })

  test('every reviewed spelling of a sensitive field is redacted with fields on', async () => {
    const { logger, sent } = setup({ fields: true })
    const names = [
      'auth',
      'pwd',
      'pass',
      'passphrase',
      'jwt',
      'otp',
      'pin',
      'ssn',
      'signature',
      'sig',
      'salt',
      'dsn',
      'DATABASE_URL',
      'connectionString',
      'url',
      'headers',
      'csrf',
      'xsrf',
      'sid',
      'cvv',
      'card',
      'creditCard',
      'oauth',
      'Auth',
      'JWT',
      'xCsrfToken',
    ]
    logger.info({
      message: 'x',
      ...Object.fromEntries(names.map((name) => [name, 'v-' + name])),
      ok: 'fine',
    })
    const [record] = await sent()
    for (const name of names) {
      assert.deepEqual(record!.attributes[name], { string: '[redacted]' }, name)
    }
    assert.deepEqual(record!.attributes.ok, { string: 'fine' })
  })

  test('plain-string array elements and numeric keys are not exported', async () => {
    const { logger, sent } = setup({ fields: true })
    logger.info({
      message: 'x',
      ids: ['a', 'b'],
      mixed: ['s', { n: 1 }, 2],
      0: 'zero',
    })
    const [record] = await sent()
    assert.deepEqual(record!.attributes.ids, { string: '[]' })
    assert.deepEqual(record!.attributes.mixed, { string: '[{"n":1},2]' })
    assert.equal(record!.attributes['0'], undefined)
  })

  test('secrets inside message text and exported strings are scrubbed', async () => {
    const { logger, sent } = setup({ fields: true })
    logger.info(
      'connect postgres://app:hunter2@db.internal/x with Bearer abc.def.ghi'
    )
    logger.info('Authorization: Basic dXNlcjpwdw== sent')
    logger.warn(
      'GET /cb?code=abc123&state=ok&access_token=zzz and sig=s1 key=k1 password=p1 pwd=p2 secret=s2 signature=s3'
    )
    logger.info({ message: 'f', note: 'see https://u:pw@h/x?token=t9' })
    const records = await sent()
    const text = JSON.stringify(records, (_k, v) =>
      typeof v === 'bigint' ? 0 : v
    )
    for (const leaked of [
      'hunter2',
      'abc.def.ghi',
      'dXNlcjpwdw',
      'abc123',
      'zzz',
      's1',
      'k1',
      'p1',
      'p2',
      's2',
      's3',
      'u:pw',
      't9',
    ]) {
      assert.equal(text.includes(leaked), false, leaked)
    }
    assert.ok(text.includes('state=ok'))
    assert.ok(text.includes('[redacted]'))
  })
  test('Cookie headers and colon-form passwords are scrubbed', async () => {
    const out = scrubText(
      'Cookie: sid=abc; theme=dark\nSet-Cookie: s=zzz; Path=/\npassword: hunter2 pwd:p4 passwd : p5 done'
    )
    for (const leaked of [
      'sid=abc',
      'theme=dark',
      's=zzz',
      'hunter2',
      'p4',
      'p5',
    ])
      assert.equal(out.includes(leaked), false, leaked)
    assert.ok(out.includes('done'))
  })

  test('scrubbing is bounded by the clip, not the input size, on hostile text', async () => {
    const MB = 1 << 20
    const rep = (unit: string) => unit.repeat(Math.ceil(MB / unit.length))
    const shapes: Record<string, string> = {
      a: 'a'.repeat(MB),
      hex: rep('deadbeef0123'),
      base64: rep('QUJDREVGR0hJSktM+/='),
      spaces: ' '.repeat(MB),
      'token=': rep('token='),
      'Bearer ': rep('Bearer '),
      'Authorization:': rep('Authorization: '),
      'a://': rep('a://'),
      'password:': rep('password: '),
      'cookie :': rep('cookie : '),
      '=': '='.repeat(MB),
      quotes: '"'.repeat(MB),
    }
    // No wall-clock budget, which a loaded machine breaks: doubling the input
    // must not change the work, because scrubbing clips it first. A quadratic
    // scrub would take about four times as long. The best of three runs
    // discards scheduler noise.
    const best = (run: () => unknown) => {
      let fastest = Infinity
      for (let n = 0; n < 3; n++) {
        const start = performance.now()
        run()
        fastest = Math.min(fastest, performance.now() - start)
      }
      return fastest
    }
    for (const [name, text] of Object.entries(shapes)) {
      assert.ok(scrubText(text).length <= SCRUB_INPUT_LIMIT * 4, name)
      const single = best(() => scrubText(text))
      const double = best(() => scrubText(text + text))
      assert.ok(
        double < Math.max(single * 3, 5),
        `${name}: ${single.toFixed(1)} ms for 1 MB, ${double.toFixed(1)} ms for 2 MB`
      )
    }
    const { logger, sent } = setup({ fields: true })
    logger.info({ message: shapes.hex, blob: shapes.base64 })
    const [record] = await sent()
    assert.ok(record!.attributes.blob !== undefined)
  })
})

describe('OtlpLogger with the sink registry', () => {
  const registrySetup = () => {
    const registry = createOtlpSinks()
    const received: string[] = []
    const sink = {
      exportSpans: () => {},
      exportLogs: (records: { body: string }[]) =>
        void received.push(...records.map((r) => r.body)),
      exportMetrics: () => {},
      flush: async () => {},
      close: async () => {},
    }
    const written: string[] = []
    const inner: Logger = {
      info: (m: unknown) => void written.push(String(m)),
      warn: () => {},
      error: () => {},
      debug: () => {},
      setLevel: () => {},
    }
    const logger = new OtlpLogger(inner, fanOutOtlp(registry))
    return { registry, sink, received, written, logger }
  }

  test('does no record work while the registry is empty', () => {
    const { logger, written, received } = registrySetup()
    let touched = 0
    logger.info({
      get message() {
        touched++
        return 'built'
      },
    } as never)
    assert.equal(touched, 0)
    assert.equal(received.length, 0)
    assert.equal(written.length, 1)
  })

  test('logs flow once a sink registers', () => {
    const { registry, sink, logger, received } = registrySetup()
    let touched = 0
    const record = () =>
      ({
        get message() {
          touched++
          return 'built'
        },
      }) as never
    logger.info(record())
    assert.equal(touched, 0, 'no record work while the registry is empty')
    assert.deepEqual(received, [])
    registry.add(sink as never, { logs: 'all' } as never)
    logger.info(record())
    assert.ok(touched > 0, 'record work resumes once a sink registers')
    assert.deepEqual(received, ['built'])
  })
})
