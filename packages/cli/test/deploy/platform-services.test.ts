import { describe, test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  assertProviderTakesPlatformServices,
  platformServicesPerBackend,
  PikkuPlatformServicesIgnoredError,
  PLATFORM_SERVICES_FILE,
  writeUnitPlatformServices,
} from '../../src/deploy/platform-services.js'

describe('writeUnitPlatformServices', () => {
  let unitDir: string

  beforeEach(() => {
    const base = join(import.meta.dir, '..', '..', '.tmp')
    mkdirSync(base, { recursive: true })
    unitDir = mkdtempSync(join(base, 'unit-platform-'))
  })
  afterEach(() => rmSync(unitDir, { recursive: true, force: true }))

  const run = (
    module: string | readonly string[] | undefined,
    extra: {
      requiredServices?: Set<string>
      projectServicesRead?: string[]
      coercionMap?: Record<string, Record<string, string>>
      requested?: string[]
    } = {}
  ) =>
    writeUnitPlatformServices({
      requested: extra.requested,
      provider: {
        name: 'fake',
        ...(module ? { platformServicesModule: () => module } : {}),
      } as never,
      ctx: {
        unit: { name: 'api' },
        unitDir,
        coercionMap: extra.coercionMap,
      } as never,
      requiredServices: extra.requiredServices ?? new Set(),
      projectServicesRead: extra.projectServicesRead,
    })

  const file = () => readFileSync(join(unitDir, PLATFORM_SERVICES_FILE), 'utf8')

  test("calls the provider's platform services module with what the unit requires", async () => {
    const result = await run('@acme/host', {
      requiredServices: new Set(['queueService']),
    })
    assert.equal(result?.importPath, './platform-services.gen.js')
    assert.match(file(), /import \* as __pikkuHost0 from "@acme\/host"/)
    assert.match(
      file(),
      /composePlatformServices\(hostModules, env, runtime, \{ requiredServices: \["queueService"\] \}\)/
    )
    assert.match(
      file(),
      /export const serverLifecycle = composeServerLifecycles\(hostModules\.map/
    )
    assert.doesNotMatch(file(), /createCoercionPlugin/)
  })

  test('what the project factory reads counts as required', async () => {
    await run('@acme/host', { projectServicesRead: ['kysely'] })
    assert.match(file(), /requiredServices: \["kysely"\]/)
  })

  test('wraps a kysely the host creates when the app has columns to convert', async () => {
    await run('@acme/host', {
      coercionMap: { users: { created_at: 'date' } },
    })
    assert.match(
      file(),
      /if \(hosted\.kysely && hosted\.kysely !== runtime\.kysely\) hosted\.kysely = coercedKysely\(hosted\.kysely\)/
    )
  })

  test('a provider with no module writes nothing and removes a stale file', async () => {
    writeFileSync(join(unitDir, PLATFORM_SERVICES_FILE), 'stale')
    assert.equal(await run(undefined), undefined)
    assert.equal(existsSync(join(unitDir, PLATFORM_SERVICES_FILE)), false)
  })

  test('several modules are imported and run in the order given', async () => {
    await run(['/host/nats.js', '/host/tag.js'])
    const content = file()
    assert.ok(
      content.indexOf('import * as __pikkuHost0 from "/host/nats.js"') <
        content.indexOf('import * as __pikkuHost1 from "/host/tag.js"')
    )
    assert.match(
      content,
      /module: __pikkuHost0 as unknown as PlatformServicesModule \},\n  \{ name: "[^"]*host\/tag\.js", module: __pikkuHost1/
    )
  })

  test("the generated file names a module by its package path or by a path from the unit, never the build machine's absolute path", async () => {
    await run([
      '/home/ci/project/node_modules/@pikku/queue-nats/dist/platform-services.js',
      join(unitDir, '..', 'host', 'tag.js'),
    ])
    const content = file()
    assert.match(
      content,
      /\{ name: "@pikku\/queue-nats\/dist\/platform-services\.js", module: __pikkuHost0/
    )
    assert.match(
      content,
      /\{ name: "\.\.\/host\/tag\.js", module: __pikkuHost1/
    )
  })

  test('the modules the host passed are written when the provider returns them', async () => {
    const result = await run(['/host/nats.js'], {
      requested: ['/host/nats.js'],
    })
    assert.equal(result?.importPath, './platform-services.gen.js')
  })

  test('refuses modules the host passed when the provider names none', async () => {
    await assert.rejects(
      run(undefined, { requested: ['/host/nats.js'] }),
      (error: Error) => {
        assert.ok(error instanceof PikkuPlatformServicesIgnoredError)
        assert.match(
          error.message,
          /Deploy provider 'fake' does not take --platformServices: it names its own platform services modules \(none\), so \/host\/nats\.js would not be in the build/
        )
        return true
      }
    )
    assert.equal(existsSync(join(unitDir, PLATFORM_SERVICES_FILE)), false)
  })

  test('refuses modules the host passed when the provider names its own instead', async () => {
    await assert.rejects(
      run('/cloud/platform.js', { requested: ['/host/nats.js'] }),
      /names its own platform services modules \(\/cloud\/platform\.js\)/
    )
  })
})

describe('assertProviderTakesPlatformServices', () => {
  const provider = (platformServicesModule?: (ctx?: unknown) => unknown) =>
    ({
      name: 'p',
      ...(platformServicesModule ? { platformServicesModule } : {}),
    }) as never

  test('nothing requested passes for any provider', () => {
    assert.deepEqual(
      assertProviderTakesPlatformServices(provider(), undefined),
      []
    )
    assert.deepEqual(assertProviderTakesPlatformServices(provider(), []), [])
  })

  test('without a unit context, a provider that returns the modules passes', () => {
    assert.deepEqual(
      assertProviderTakesPlatformServices(
        provider(() => ['/a.js', '/b.js']),
        ['/a.js', '/b.js']
      ),
      ['/a.js', '/b.js']
    )
  })

  test('without a unit context, a provider that names none or cannot answer is refused', () => {
    assert.throws(
      () => assertProviderTakesPlatformServices(provider(), ['/a.js']),
      PikkuPlatformServicesIgnoredError
    )
    assert.throws(
      () =>
        assertProviderTakesPlatformServices(
          provider((ctx: any) => ctx.unit.name),
          ['/a.js']
        ),
      /Deploy provider 'p' does not take --platformServices/
    )
  })
})

describe('platformServicesPerBackend', () => {
  const takes = {
    name: 'standalone',
    platformServicesModule: () => ['/a.js'],
  } as never
  const ignores = { name: 'cloudflare' } as never

  test('nothing requested gives every backend nothing', () => {
    const warnings: string[] = []
    const chosen = platformServicesPerBackend(
      [{ name: 'api', provider: ignores }],
      [],
      { warn: (m: string) => warnings.push(m) }
    )
    assert.deepEqual(chosen.get('api'), [])
    assert.deepEqual(warnings, [])
  })

  test('backends whose provider takes the modules get them; the others build without, with a warning', () => {
    const warnings: string[] = []
    const chosen = platformServicesPerBackend(
      [
        { name: 'api', provider: takes },
        { name: 'web', provider: ignores },
      ],
      ['/a.js'],
      { warn: (m: string) => warnings.push(m) }
    )
    assert.deepEqual(chosen.get('api'), ['/a.js'])
    assert.deepEqual(chosen.get('web'), [])
    assert.equal(warnings.length, 1)
    assert.match(
      warnings[0]!,
      /Backend 'web' \(cloudflare\) does not take --platformServices/
    )
  })

  test('a run with no backend refuses requested modules with a typed error naming them', () => {
    assert.throws(
      () => platformServicesPerBackend([], ['/a.js', '/b.js'], { warn() {} }),
      (error: unknown) => {
        assert.ok(error instanceof PikkuPlatformServicesIgnoredError)
        assert.match((error as Error).message, /\/a\.js, \/b\.js/)
        return true
      }
    )
  })

  test('when no backend takes them the run is refused', () => {
    assert.throws(
      () =>
        platformServicesPerBackend(
          [{ name: 'web', provider: ignores }],
          ['/a.js'],
          { warn() {} }
        ),
      PikkuPlatformServicesIgnoredError
    )
  })
})
