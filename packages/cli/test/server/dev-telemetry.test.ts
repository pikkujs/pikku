import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeTraces } from '@pikku/test'
import { createTrace } from '@pikku/core/trace'
import { createDevTelemetry } from '../../src/server/dev-telemetry.js'

const ENDPOINT = {
  PIKKU_OTLP_ENDPOINT: 'http://127.0.0.1:4318/v1/otlp',
  PIKKU_PROJECT: 'shop',
  PIKKU_STAGE: '_workspace',
}

const serviceName = async (
  options: Parameters<typeof createDevTelemetry>[0]
) => {
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')
  let resource: ReturnType<typeof decodeTraces>['resource'] | undefined
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      if (req.url?.endsWith('/traces'))
        resource = decodeTraces(Buffer.concat(chunks)).resource
      res.end()
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const telemetry = createDevTelemetry({
      ...options,
      env: {
        ...options.env,
        OTEL_EXPORTER_OTLP_ENDPOINT:
          'http://127.0.0.1:' + (server.address() as { port: number }).port,
      },
    })
    telemetry.tracer.startSpan('fn', createTrace()).end()
    await telemetry.flush()
    await telemetry.close()
    return resource
  } finally {
    server.close()
  }
}

test('live runs are optional and need no collector', async () => {
  const options = { mode: 'inline' as const, env: {}, rootDir: '/p/shop' }
  const plain = createDevTelemetry(options)
  assert.equal(plain.otlpLive, undefined)
  const telemetry = createDevTelemetry({ ...options, publishRuns: () => {} })
  const span = telemetry.tracer.startSpan('job', createTrace(), {
    attributes: { 'pikku.function.id': 'job' },
  })
  assert.equal(telemetry.otlpLive!.snapshot().open.length, 1)
  span.end()
  await telemetry.close()
  assert.equal(telemetry.otlpLive!.closed, true)
})

test('the process that serves sends spans with the project and stage of the environment', async () => {
  const resource = await serviceName({
    mode: 'inline',
    env: ENDPOINT,
    rootDir: '/p/shop',
    version: '1.2.3',
  })
  assert.deepEqual(resource!['pikku.project'], { string: 'shop' })
  assert.deepEqual(resource!['pikku.stage'], { string: '_workspace' })
  assert.deepEqual(resource!['service.name'], { string: 'shop' })
  assert.deepEqual(resource!['service.version'], { string: '1.2.3' })
})

test('the parent of several backends is inert even with an endpoint in its environment: its backends send, it does not', async () => {
  const telemetry = createDevTelemetry({
    mode: 'parent',
    env: ENDPOINT,
    rootDir: '/p/shop',
  })
  assert.equal(telemetry.enabled, false)
  assert.equal(
    await serviceName({ mode: 'parent', env: ENDPOINT, rootDir: '/p/shop' }),
    undefined
  )
})

test('each served backend names itself in its service name', async () => {
  const api = await serviceName({
    mode: 'inline',
    env: ENDPOINT,
    rootDir: '/p/shop',
    backend: 'api',
  })
  const worker = await serviceName({
    mode: 'inline',
    env: { ...ENDPOINT, PIKKU_OTLP_SERVICE_NAME: 'shop' },
    rootDir: '/p/shop',
    backend: 'worker',
  })
  assert.deepEqual(api!['service.name'], { string: 'shop.api' })
  assert.deepEqual(worker!['service.name'], { string: 'shop.worker' })
  assert.deepEqual(api!['pikku.project'], { string: 'shop' })
})

test('a dev server with no backend named keeps the plain service name, set or not', async () => {
  const unset = await serviceName({
    mode: 'inline',
    env: ENDPOINT,
    rootDir: '/p/shop',
  })
  const set = await serviceName({
    mode: 'inline',
    env: { ...ENDPOINT, PIKKU_OTLP_SERVICE_NAME: 'billing' },
    rootDir: '/p/shop',
  })
  assert.deepEqual(unset!['service.name'], { string: 'shop' })
  assert.deepEqual(set!['service.name'], { string: 'billing' })
})

test('a non-loopback endpoint stops the process that serves, at boot', () => {
  assert.throws(
    () =>
      createDevTelemetry({
        mode: 'inline',
        env: { PIKKU_OTLP_ENDPOINT: 'https://telemetry.example.com/v1/otlp' },
        rootDir: '/p/shop',
      }),
    /loopback|PIKKU_OTLP_ALLOW_REMOTE/
  )
})
