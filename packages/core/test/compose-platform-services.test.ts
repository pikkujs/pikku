import { describe, test } from 'node:test'
import assert from 'node:assert'
import {
  composePlatformServices,
  composeServerLifecycles,
  withCoreServiceDefaults,
} from '../src/compose-platform-services.js'
import { ConsoleLogger } from '../src/services/logger-console.js'
import { LocalVariablesService } from '../src/services/local-variables.js'
import { LocalSecretService } from '../src/services/local-secrets.js'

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
    const { secrets, ...first } = seen[0]!
    assert.deepStrictEqual(first, { logger: 'runtime', queueService: 'memory' })
    assert.ok(secrets instanceof LocalSecretService)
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

  test('a module gets the secrets of the app, and one that leaves them adds none', async () => {
    const { logger } = quiet()
    const read: unknown[] = []
    const look = {
      createPlatformServices: async (_env: unknown, { secrets }: any) => {
        read.push((await secrets.getSecret('KEY')).reveal())
        return {}
      },
    }
    const compose = (
      modules: Parameters<typeof composePlatformServices>[0],
      runtime = {}
    ) =>
      composePlatformServices(
        modules,
        { KEY: 'env' },
        runtime,
        { requiredServices: [] },
        logger
      )
    assert.deepStrictEqual(await compose([{ name: 'look', module: look }]), {})

    const variables = new LocalVariablesService({ KEY: 'variables' })
    await compose([
      {
        name: 'variables',
        module: { createPlatformServices: () => ({ variables }) },
      },
      { name: 'look', module: look },
    ])

    const secrets = new LocalSecretService(
      new LocalVariablesService({ KEY: 'vault' })
    )
    const services = await compose([
      {
        name: 'vault',
        module: { createPlatformServices: () => ({ secrets }) },
      },
      { name: 'look', module: look },
    ])
    assert.strictEqual(services.secrets, secrets)

    await compose([{ name: 'look', module: look }], { secrets })
    assert.deepStrictEqual(read, ['env', 'variables', 'vault', 'vault'])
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

  test('a stop hook that rejects does not skip the ones after it; the first error is rethrown', async () => {
    const calls: string[] = []
    const errors: unknown[] = []
    const lifecycle = composeServerLifecycles([
      {
        beforeStop: () => void calls.push('host:beforeStop'),
        afterStop: () => void calls.push('host:afterStop'),
      },
      {
        beforeStop: async () => {
          calls.push('second:beforeStop')
          throw new Error('second failed')
        },
      },
      {
        beforeStop: async () => {
          calls.push('app:beforeStop')
          throw new Error('app failed')
        },
      },
    ])
    const services = {
      logger: { error: (...args: unknown[]) => errors.push(args) },
    } as never
    await assert.rejects(lifecycle.beforeStop!(services), /app failed/)
    assert.deepStrictEqual(calls, [
      'app:beforeStop',
      'second:beforeStop',
      'host:beforeStop',
    ])
    // The first error is the caller's to log; only the others are logged here.
    assert.strictEqual(errors.length, 1)
    await lifecycle.afterStop!(services)
    assert.deepStrictEqual(calls.at(-1), 'host:afterStop')
  })

  test('a beforeStart that rejects stops what already started, in reverse, then rethrows', async () => {
    const calls: string[] = []
    const named = (name: string) => ({
      beforeStart: () => void calls.push(`${name}:beforeStart`),
      beforeStop: () => void calls.push(`${name}:beforeStop`),
      afterStop: () => void calls.push(`${name}:afterStop`),
    })
    const lifecycle = composeServerLifecycles([
      named('host1'),
      named('host2'),
      {
        ...named('app'),
        beforeStart: async () => {
          calls.push('app:beforeStart')
          throw new Error('app failed')
        },
      },
      named('after'),
    ])
    await assert.rejects(lifecycle.beforeStart!({} as never), /app failed/)
    assert.deepStrictEqual(calls, [
      'host1:beforeStart',
      'host2:beforeStart',
      'app:beforeStart',
      'host2:beforeStop',
      'host1:beforeStop',
      'host2:afterStop',
      'host1:afterStop',
    ])
  })

  test('an afterStart that rejects stops every lifecycle, in reverse, then rethrows', async () => {
    const calls: string[] = []
    const lifecycle = composeServerLifecycles([
      {
        afterStart: async () => {
          calls.push('host:afterStart')
        },
        beforeStop: () => void calls.push('host:beforeStop'),
      },
      {
        afterStart: async () => {
          throw new Error('app failed')
        },
        beforeStop: async () => {
          calls.push('app:beforeStop')
          throw new Error('app stop failed too')
        },
      },
    ])
    await assert.rejects(lifecycle.afterStart!({} as never), /app failed/)
    assert.deepStrictEqual(calls, [
      'host:afterStart',
      'app:beforeStop',
      'host:beforeStop',
    ])
  })

  test('nested compositions roll back once, in the normal reverse order', async () => {
    const calls: string[] = []
    const named = (name: string, failAfterStart = false) => ({
      beforeStart: () => void calls.push(`${name}:beforeStart`),
      afterStart: async () => {
        calls.push(`${name}:afterStart`)
        if (failAfterStart) throw new Error(`${name} failed`)
      },
      beforeStop: () => void calls.push(`${name}:beforeStop`),
      afterStop: () => void calls.push(`${name}:afterStop`),
    })
    // As dev and serve do: the hosts composed first, then with the app.
    const hosts = composeServerLifecycles([named('h1'), named('h2', true)])
    const lifecycle = composeServerLifecycles([hosts, named('app')])
    await lifecycle.beforeStart!({} as never)
    calls.length = 0
    await assert.rejects(lifecycle.afterStart!({} as never), /h2 failed/)
    assert.deepStrictEqual(calls, [
      'h1:afterStart',
      'h2:afterStart',
      'app:beforeStop',
      'h2:beforeStop',
      'h1:beforeStop',
      'app:afterStop',
      'h2:afterStop',
      'h1:afterStop',
    ])
  })

  test('a nested composition stops in the same order as a flat one', async () => {
    const calls: string[] = []
    const named = (name: string) => ({
      beforeStop: () => void calls.push(`${name}:beforeStop`),
    })
    const lifecycle = composeServerLifecycles([
      composeServerLifecycles([named('h1'), named('h2')]),
      named('app'),
    ])
    await lifecycle.beforeStop!({} as never)
    assert.deepStrictEqual(calls, [
      'app:beforeStop',
      'h2:beforeStop',
      'h1:beforeStop',
    ])
  })
})

describe('withCoreServiceDefaults', () => {
  test('builds a logger, variables and secrets the host did not pass', async () => {
    const services = withCoreServiceDefaults({})
    assert.ok(services.logger instanceof ConsoleLogger)
    assert.ok(services.variables instanceof LocalVariablesService)
    assert.ok(services.secrets instanceof LocalSecretService)
    assert.strictEqual(services.schema, undefined)
  })

  test('reads secrets through the variables the host passed', async () => {
    const variables = new LocalVariablesService({ API_KEY: 'k' })
    const services = withCoreServiceDefaults({ variables })
    assert.strictEqual(services.variables, variables)
    assert.strictEqual(
      (await services.secrets.getSecret('API_KEY')).reveal(),
      'k'
    )
  })

  test('keeps every service the host passed', () => {
    const host = {
      logger: new ConsoleLogger(),
      variables: new LocalVariablesService({}),
      secrets: new LocalSecretService(),
      schema: {} as any,
      cache: 'host-cache' as any,
    }
    const services = withCoreServiceDefaults(host, () => {
      throw new Error('not built when the host passed one')
    })
    for (const key of Object.keys(host) as (keyof typeof host)[]) {
      assert.strictEqual(services[key], host[key])
    }
  })

  test('builds the schema service over the logger it settled on', () => {
    const logger = new ConsoleLogger()
    const built: unknown[] = []
    const services = withCoreServiceDefaults({ logger }, (l) => {
      built.push(l)
      return { tag: 'schema' } as any
    })
    assert.deepStrictEqual(built, [logger])
    assert.deepStrictEqual(services.schema, { tag: 'schema' })
  })
})
