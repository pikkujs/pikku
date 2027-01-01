import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { StandaloneProviderAdapter } from '../src/adapter.js'

const ctx = {
  unit: {
    name: 'app',
    role: 'function',
    services: [{ capability: 'kv', sourceServiceName: 'browser' }],
  },
  unitDir: '/build/app',
  bootstrapPath: './.pikku/pikku-bootstrap.gen.js',
  configImport: `import { createConfig } from './config.js'`,
  configVar: 'createConfig',
  servicesImport: `import { createSingletonServices } from './services.js'`,
  servicesVar: 'createSingletonServices',
  singletonServicesImport: '',
  servicesType: 'Record<string, unknown>',
  mcpImport: '',
  mcpServerOption: '',
} as never

describe(`StandaloneProviderAdapter services`, () => {
  test('without a generated platform-services file the entry has none', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(ctx)

    assert.doesNotMatch(source, /createPlatformServices/)
    assert.doesNotMatch(source, /platformServices/)
  })

  test('the entry imports the generated file, calls it and spreads it last', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource({
      ...(ctx as object),
      platformServices: { importPath: './platform-services.gen.js' },
    } as never)

    assert.match(
      source,
      /import \{ createPlatformServices, serverLifecycle as __pikkuHostLifecycle \} from '\.\/platform-services\.gen\.js'/
    )
    assert.match(
      source,
      /const platformServices = await createPlatformServices\(process\.env as Record<string, string \| undefined>, \{ logger, schedulerService, queueService, workflowService, triggerService, triggerSourceStore, eventHub, secrets: __pikkuSecrets \}\)/
    )
    assert.match(
      source,
      /analyticsSinks: __pikkuAnalyticsSinks,\n    \.\.\.platformServices,\n  \}\)/,
      'provided services must be spread last so they override the defaults'
    )
    assert.doesNotMatch(source, /const createPlatformServices = async/)
  })

  test('a module gets the secrets of the release, and one that leaves them changes nothing', () => {
    const generate = (extra: object) =>
      new StandaloneProviderAdapter({}).generateEntrySource({
        ...(ctx as object),
        platformServices: { importPath: './platform-services.gen.js' },
        ...extra,
      } as never)
    const content = { uploadUrlPrefix: '/upload', assetUrlPrefix: '/assets' }
    for (const source of [generate({}), generate({ content })]) {
      assert.equal(
        source.split(
          `import { LocalSecretService } from '@pikku/core/services'`
        ).length,
        2,
        'imported once'
      )
      const made = source.indexOf(
        'const __pikkuSecrets = new LocalSecretService()'
      )
      const call = source.indexOf('await createPlatformServices(')
      const left = source.indexOf(
        'if (platformServices.secrets === __pikkuSecrets) delete platformServices.secrets'
      )
      assert.ok(made !== -1 && made < call && call < left)
      assert.ok(left < source.indexOf('    ...platformServices,'))
    }
  })

  test('services run after the database is opened and see it as runtime.kysely', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource({
      ...(ctx as object),
      db: { engine: 'sqlite' },
      platformServices: { importPath: './platform-services.gen.js' },
    } as never)

    const call = source.indexOf('await createPlatformServices(')
    assert.ok(call > source.indexOf('const kysely ='))
    assert.match(
      source.slice(call),
      /^await createPlatformServices\(process\.env as Record<string, string \| undefined>, \{ logger, kysely, /
    )
  })
})

describe(`StandaloneProviderAdapter server lifecycle`, () => {
  const lifecycle = { importPath: './lifecycle.js', variable: 'lifecycle' }
  const platformServices = { importPath: './platform-services.gen.js' }
  const generate = (extra: object) =>
    new StandaloneProviderAdapter({}).generateEntrySource({
      ...(ctx as object),
      ...extra,
    } as never)
  const at = (source: string, needle: string) => {
    const index = source.indexOf(needle)
    assert.notEqual(index, -1, `missing: ${needle}`)
    return index
  }

  test('the app lifecycle runs around the server, on the signal path too', () => {
    const source = generate({ lifecycle })
    assert.ok(
      at(source, '__pikkuLifecycle?.beforeStart') <
        at(source, 'await server.start()') &&
        at(source, 'await server.start()') <
          at(source, '__pikkuLifecycle?.afterStart')
    )
    assert.match(
      source,
      /server\.enableExitOnSignals\(\{ beforeStop: async \(\) => \{ await __pikkuLifecycle\?\.beforeStop\?\.\(singletonServices\) \}, afterStop: async \(\) => \{ await __pikkuLifecycle\?\.afterStop\?\.\(singletonServices\); await __pikkuTelemetry\.close\(\) \} \}\)/
    )
  })

  test('the pool is closed after the app afterStop', () => {
    const source = generate({
      lifecycle,
      db: { engine: 'postgres' },
    })
    assert.match(
      source,
      /afterStop: async \(\) => \{ await __pikkuLifecycle\?\.afterStop\?\.\(singletonServices\); await __pikkuPg\.close\(\); await __pikkuTelemetry\.close\(\) \}/
    )
  })
})

describe('StandaloneProviderAdapter host platform services', () => {
  test('names no module unless the host passed some', () => {
    assert.equal(
      new StandaloneProviderAdapter({}).platformServicesModule(),
      undefined
    )
    assert.equal(
      new StandaloneProviderAdapter({
        platformServices: [],
      }).platformServicesModule(),
      undefined
    )
  })

  test('returns the modules the host passed, in order', () => {
    assert.deepEqual(
      new StandaloneProviderAdapter({
        platformServices: ['/abs/nats.js', '/abs/tag.js'],
      }).platformServicesModule(),
      ['/abs/nats.js', '/abs/tag.js']
    )
  })

  const generate = (extra: object) =>
    new StandaloneProviderAdapter({}).generateEntrySource({
      ...(ctx as object),
      platformServices: { importPath: './platform-services.gen.js' },
      ...extra,
    } as never)

  test("the host lifecycle is composed before the app's and drives every hook", () => {
    const source = generate({
      lifecycle: { importPath: './lifecycle.js', variable: 'lifecycle' },
    })
    assert.match(
      source,
      /const __pikkuServerLifecycle = composeServerLifecycles\(\[__pikkuHostLifecycle, __pikkuLifecycle\]\)/
    )
    assert.match(
      source,
      /await __pikkuServerLifecycle\?\.beforeStart\?\.\(singletonServices\)/
    )
    assert.match(
      source,
      /await __pikkuServerLifecycle\?\.afterStart\?\.\(singletonServices\)/
    )
    assert.match(
      source,
      /beforeStop: async \(\) => \{ await __pikkuServerLifecycle\?\.beforeStop\?\.\(singletonServices\) \}, afterStop: async \(\) => \{ await __pikkuServerLifecycle\?\.afterStop\?\.\(singletonServices\);/
    )
    assert.doesNotMatch(source, /await __pikkuLifecycle\?\./)
  })

  test('with no app lifecycle the host lifecycle still runs', () => {
    const source = generate({})
    assert.match(
      source,
      /const __pikkuServerLifecycle = composeServerLifecycles\(\[__pikkuHostLifecycle\]\)/
    )
    assert.match(
      source,
      /await __pikkuServerLifecycle\?\.beforeStart\?\.\(singletonServices\)/
    )
  })

  test('the host lifecycle starts after the singletons are set', () => {
    const source = generate({})
    assert.ok(
      source.indexOf("pikkuState(null, 'package', 'singletonServices'") <
        source.indexOf('__pikkuServerLifecycle?.beforeStart')
    )
  })

  test('a non-serve command exits before the host modules run', () => {
    const source = generate({})
    assert.ok(
      source.indexOf("if (__pikkuCommand.kind !== 'serve') process.exit(0)") <
        source.indexOf('await createPlatformServices(')
    )
  })
})
