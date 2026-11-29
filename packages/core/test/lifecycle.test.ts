import { describe, test } from 'node:test'
import assert from 'node:assert'
import {
  composePlatformServices,
  composeServerLifecycles,
  onShutdownSignals,
} from '../src/lifecycle.js'

describe('onShutdownSignals', () => {
  test('runs once however many signals arrive while stopping', async () => {
    const events: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const dispose = onShutdownSignals(async (signal) => {
      events.push(`start:${signal}`)
      await gate
      events.push('done')
    })
    try {
      process.emit('SIGTERM')
      process.emit('SIGTERM')
      process.emit('SIGINT')
      await new Promise((resolve) => setImmediate(resolve))
      assert.deepStrictEqual(events, ['start:SIGTERM'])
      release()
      await new Promise((resolve) => setImmediate(resolve))
      assert.deepStrictEqual(events, ['start:SIGTERM', 'done'])
    } finally {
      dispose()
    }
    assert.strictEqual(process.listenerCount('SIGTERM'), 0)
  })
})

describe('composePlatformServices', () => {
  const quiet = () => {
    const warnings: string[] = []
    return { warnings, logger: { warn: (m: string) => warnings.push(m) } }
  }

  test('runs the modules in order, each over what came before', async () => {
    const { warnings, logger } = quiet()
    const seen: Record<string, unknown>[] = []
    const services = await composePlatformServices(
      [
        {
          name: 'first',
          module: {
            createPlatformServices: (_env, services) => {
              seen.push(services)
              return { queueService: 'nats', tag: 'first' }
            },
          },
        },
        {
          name: 'second',
          module: {
            createPlatformServices: (env, services, { requiredServices }) => {
              seen.push(services)
              return { other: `${env.X}:${requiredServices.join()}` }
            },
          },
        },
      ],
      { X: 'x' },
      { logger: 'runtime', queueService: 'memory' },
      { requiredServices: ['queueService'] },
      logger
    )
    assert.deepStrictEqual(services, {
      logger: 'runtime',
      queueService: 'nats',
      tag: 'first',
      other: 'x:queueService',
    })
    assert.deepStrictEqual(seen[0], {
      logger: 'runtime',
      queueService: 'memory',
    })
    assert.strictEqual(seen[1]!.queueService, 'nats')
    assert.deepStrictEqual(warnings, [])
  })

  test('a later module wins a key an earlier one returned, with a warning', async () => {
    const { warnings, logger } = quiet()
    const services = await composePlatformServices(
      [
        { name: 'a', module: { createPlatformServices: () => ({ k: 1 }) } },
        { name: 'b', module: { createPlatformServices: () => ({ k: 2 }) } },
      ],
      {},
      {},
      { requiredServices: [] },
      logger
    )
    assert.strictEqual(services.k, 2)
    assert.deepStrictEqual(warnings, [
      "Platform services module 'b' replaces the k that 'a' returned.",
    ])
  })

  test('a module returning nothing keeps what the runtime built', async () => {
    const services = await composePlatformServices(
      [{ name: 'a', module: { createPlatformServices: async () => ({}) } }],
      {},
      { queueService: 'memory' },
      { requiredServices: [] }
    )
    assert.deepStrictEqual(services, { queueService: 'memory' })
  })

  test('a lifecycle-only module adds no services', async () => {
    const services = await composePlatformServices(
      [{ name: 'a', module: { serverLifecycle: {} } }],
      {},
      { q: 1 },
      { requiredServices: [] }
    )
    assert.deepStrictEqual(services, { q: 1 })
  })

  test('refuses a module that exports neither', async () => {
    await assert.rejects(
      composePlatformServices(
        [{ name: './host.js', module: {} }],
        {},
        {},
        { requiredServices: [] }
      ),
      /'\.\/host\.js' exports neither createPlatformServices nor serverLifecycle/
    )
  })
})

describe('composeServerLifecycles', () => {
  test('starts in order and stops in reverse, skipping missing ones', async () => {
    const calls: string[] = []
    const named = (name: string) => ({
      beforeStart: () => void calls.push(`${name}:beforeStart`),
      afterStart: () => void calls.push(`${name}:afterStart`),
      beforeStop: () => void calls.push(`${name}:beforeStop`),
      afterStop: () => void calls.push(`${name}:afterStop`),
    })
    const lifecycle = composeServerLifecycles([
      named('host1'),
      undefined,
      { beforeStart: () => void calls.push('host2:beforeStart') },
      named('app'),
    ])
    const services = {} as never
    await lifecycle.beforeStart!(services)
    await lifecycle.afterStart!(services)
    await lifecycle.beforeStop!(services)
    await lifecycle.afterStop!(services)
    assert.deepStrictEqual(calls, [
      'host1:beforeStart',
      'host2:beforeStart',
      'app:beforeStart',
      'host1:afterStart',
      'app:afterStart',
      'app:beforeStop',
      'host1:beforeStop',
      'app:afterStop',
      'host1:afterStop',
    ])
  })

  test('passes the services to every hook', async () => {
    let got: unknown
    const lifecycle = composeServerLifecycles([
      { beforeStart: (s) => void (got = s) },
    ])
    const services = { logger: 'l' } as never
    await lifecycle.beforeStart!(services)
    assert.strictEqual(got, services)
  })
})
