import { describe, test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  assertPlatformServicesExports,
  loadPlatformServicesOption,
  PikkuPlatformServicesOptionError,
  resolveBuildPlatformServices,
  resolveModule,
} from '../../../src/functions/commands/platform-services-option.js'

describe('loadPlatformServicesOption', () => {
  let root: string

  beforeEach(() => {
    const base = join(import.meta.dir, '..', '..', '..', '.tmp')
    mkdirSync(base, { recursive: true })
    root = mkdtempSync(join(base, 'platform-option-'))
    writeFileSync(join(root, 'package.json'), '{"name":"app","type":"module"}')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  const hostModule = (name: string) =>
    `export const createPlatformServices = (env, services, context) => ({
  mailer: '${name} for ' + env.WHO + ' over ' + services.mailer,
  seen: context.requiredServices,
})\n`
  const load = (
    specifiers: string | string[] | undefined,
    services: Record<string, unknown> = { mailer: 'local', kept: 1 }
  ) =>
    loadPlatformServicesOption(specifiers, services, {
      rootDir: root,
      env: { WHO: 'dev' },
      requiredServices: ['mailer'],
    })

  test('without the option the services come back untouched, with no lifecycle', async () => {
    const services = { mailer: 'local' }
    const loaded = await load(undefined, services)
    assert.equal(loaded.services, services)
    assert.equal(loaded.serverLifecycle, undefined)
  })

  test('the last message catcher of the modules is handed on, and none when they have none', async () => {
    const catcher = (name: string, on = 'env.WHO') =>
      `export const createMessageCatcher = (env) => ${on} ? async () => ({ reference: '${name}' }) : undefined\n`
    write('a.mjs', catcher('a'))
    write('b.mjs', catcher('b'))
    write('off.mjs', catcher('off', 'env.NOTHING'))
    write('plain.mjs', hostModule('plain'))
    const take = async (...modules: string[]) =>
      (await load(modules)).catchMessage?.({ provider: 'email', input: {} })
    assert.deepEqual(await take('./a.mjs', './b.mjs', './off.mjs'), {
      reference: 'b',
    })
    assert.equal(await take('./plain.mjs'), undefined)
  })

  test('a path is read from the project root, and what the module returns replaces the local services', async () => {
    write('host/platform.mjs', hostModule('path'))
    assert.deepEqual((await load('./host/platform.mjs')).services, {
      mailer: 'path for dev over local',
      kept: 1,
      seen: ['mailer'],
    })
  })

  test('an absolute path works', async () => {
    write('elsewhere/platform.mjs', hostModule('absolute'))
    const { services } = await load(join(root, 'elsewhere/platform.mjs'))
    assert.equal(services.mailer, 'absolute for dev over local')
  })

  test('a package subpath that only exports to import resolves from the project', async () => {
    write(
      'node_modules/@host/tools/package.json',
      '{"name":"@host/tools","type":"module","exports":{"./platform":{"import":"./platform.js"}}}'
    )
    write('node_modules/@host/tools/platform.js', hostModule('package'))
    const { services } = await load('@host/tools/platform')
    assert.equal(services.mailer, 'package for dev over local')
  })

  test('stacked modules run in order, and their lifecycles start in order and stop in reverse', async () => {
    const calls: string[] = []
    ;(globalThis as any).__pikkuOptionCalls = calls
    const withLifecycle = (name: string) =>
      `${hostModule(name)}export const serverLifecycle = {
  beforeStart: () => globalThis.__pikkuOptionCalls.push('${name}:beforeStart'),
  afterStop: () => globalThis.__pikkuOptionCalls.push('${name}:afterStop'),
}\n`
    write('a.mjs', withLifecycle('a'))
    write('b.mjs', withLifecycle('b'))
    const { services, serverLifecycle } = await load(['./a.mjs', './b.mjs'])
    assert.equal(services.mailer, 'b for dev over a for dev over local')
    await serverLifecycle!.beforeStart!({} as never)
    await serverLifecycle!.afterStop!({} as never)
    assert.deepEqual(calls, [
      'a:beforeStart',
      'b:beforeStart',
      'b:afterStop',
      'a:afterStop',
    ])
  })

  test('a lifecycle-only module adds no services and its lifecycle runs', async () => {
    write(
      'life.mjs',
      'export const serverLifecycle = { beforeStart: () => {} }\n'
    )
    const { services, serverLifecycle } = await load('./life.mjs')
    assert.deepEqual(services, { mailer: 'local', kept: 1 })
    assert.ok(serverLifecycle?.beforeStart)
  })

  test('a package that cannot be found is named, without a stack', async () => {
    await assert.rejects(load('@host/missing'), (error: Error) => {
      assert.ok(error instanceof PikkuPlatformServicesOptionError)
      assert.match(error.message, /'@host\/missing' was not found/)
      return true
    })
  })

  test('a module with neither export is refused', async () => {
    write('empty.mjs', 'export const other = 1\n')
    await assert.rejects(
      load('./empty.mjs'),
      /exports neither createPlatformServices nor serverLifecycle/
    )
  })

  test('the same module named twice is refused', async () => {
    write('host/platform.mjs', hostModule('path'))
    await assert.rejects(
      load(['./host/platform.mjs', join(root, 'host/platform.mjs')]),
      /names .*platform\.mjs twice/
    )
  })
})

describe('resolveBuildPlatformServices', () => {
  let root: string

  beforeEach(() => {
    // Outside any node_modules ancestry, so the project-only lookup cannot see
    // the workspace's packages and a CLI-install fallback is really exercised.
    root = mkdtempSync(join(realpathSync(tmpdir()), 'platform-build-'))
    writeFileSync(join(root, 'package.json'), '{"name":"app","type":"module"}')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const pkg = (
    dir: string,
    manifest: object,
    files: Record<string, string>
  ) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), content)
    }
  }
  const fakeCore = (dir: string, version: string, internal = true) =>
    pkg(
      dir,
      {
        name: '@pikku/core',
        version,
        type: 'module',
        exports: {
          './package.json': './package.json',
          './lifecycle': './lifecycle.js',
          ...(internal
            ? { './internal/platform-services': './compose.js' }
            : {}),
        },
      },
      { 'lifecycle.js': '', 'compose.js': '' }
    )

  test('nothing given resolves to nothing', () => {
    assert.deepEqual(resolveBuildPlatformServices(undefined, root), [])
  })

  test('paths and project packages resolve to files, in order', () => {
    mkdirSync(join(root, 'host'), { recursive: true })
    writeFileSync(join(root, 'host', 'a.mjs'), '')
    pkg(
      join(root, 'node_modules', '@host', 'b'),
      {
        name: '@host/b',
        type: 'module',
        exports: { '.': { import: './b.js' } },
      },
      { 'b.js': '' }
    )
    assert.deepEqual(
      resolveBuildPlatformServices(['./host/a.mjs', '@host/b'], root),
      [
        join(root, 'host', 'a.mjs'),
        join(root, 'node_modules', '@host', 'b', 'b.js'),
      ]
    )
  })

  test("a package the project cannot see resolves from the CLI's own install", () => {
    assert.equal(
      resolveModule('@pikku/queue-nats/platform-services', root),
      undefined,
      'the project must not see the package, or the fallback is not tested'
    )
    const [path] = resolveBuildPlatformServices(
      ['@pikku/queue-nats/platform-services'],
      root
    )
    assert.match(path!, /queue-nats[\\/]dist[\\/]platform-services\.js$/)
  })

  test('a missing path does not fall back, and is named without a stack', () => {
    assert.throws(
      () => resolveBuildPlatformServices(['./nope.mjs'], root),
      (error: Error) => {
        assert.ok(error instanceof PikkuPlatformServicesOptionError)
        assert.match(error.message, /'\.\/nope\.mjs' was not found/)
        return true
      }
    )
  })

  test('the same file named twice, by package and by path, is refused', () => {
    pkg(
      join(root, 'node_modules', '@host', 'b'),
      { name: '@host/b', type: 'module', exports: { '.': './b.js' } },
      { 'b.js': '' }
    )
    assert.throws(
      () =>
        resolveBuildPlatformServices(
          ['@host/b', './node_modules/@host/b/b.js'],
          root
        ),
      /names .*b\.js twice/
    )
  })

  test("a module that would bundle its own @pikku/core beside the project's is refused", () => {
    fakeCore(join(root, 'node_modules', '@pikku', 'core'), '0.12.200')
    const host = join(root, 'node_modules', '@host', 'b')
    pkg(
      host,
      { name: '@host/b', type: 'module', exports: { '.': './b.js' } },
      {
        'b.js':
          "import { lifecycle } from '@pikku/core/lifecycle'\nexport const createPlatformServices = () => lifecycle\n",
      }
    )
    fakeCore(join(host, 'node_modules', '@pikku', 'core'), '0.12.100')
    writeFileSync(
      join(host, 'node_modules', '@pikku', 'core', 'lifecycle.js'),
      'export const lifecycle = {}\n'
    )
    assert.throws(
      () => resolveBuildPlatformServices(['@host/b'], root),
      /second copy of @pikku\/core/
    )
  })

  // Studio's inbox module: another copy of core resolves from where it sits,
  // but it imports core for types alone, so a bundle of it carries none.
  test('a module that resolves another @pikku/core but imports it for types alone is accepted', () => {
    fakeCore(join(root, 'node_modules', '@pikku', 'core'), '0.12.200')
    const host = join(root, 'elsewhere')
    mkdirSync(host, { recursive: true })
    writeFileSync(
      join(host, 'inbox.ts'),
      "import type { EmailService } from '@pikku/core/lifecycle'\nexport const createPlatformServices = (): { messaging?: { email: EmailService } } => ({})\n"
    )
    fakeCore(join(host, 'node_modules', '@pikku', 'core'), '0.12.100')
    assert.deepEqual(
      resolveBuildPlatformServices(['./elsewhere/inbox.ts'], root),
      [join(host, 'inbox.ts')]
    )
  })

  test('a project whose @pikku/core is too old for host modules is refused, naming the version', () => {
    fakeCore(join(root, 'node_modules', '@pikku', 'core'), '0.12.1', false)
    mkdirSync(join(root, 'host'), { recursive: true })
    writeFileSync(join(root, 'host', 'a.mjs'), '')
    assert.throws(
      () => resolveBuildPlatformServices(['./host/a.mjs'], root),
      /@pikku\/core 0\.12\.1\b.*internal\/platform-services/
    )
  })
})

describe('assertPlatformServicesExports', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(realpathSync(tmpdir()), 'platform-exports-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('a module with either export passes, one with neither is refused at build', async () => {
    writeFileSync(join(root, 'ok.mjs'), 'export const serverLifecycle = {}\n')
    writeFileSync(
      join(root, 'typo.mjs'),
      'export const createPlatformService = () => ({})\n'
    )
    await assertPlatformServicesExports([join(root, 'ok.mjs')])
    await assert.rejects(
      assertPlatformServicesExports([join(root, 'typo.mjs')]),
      (error: Error) => {
        assert.ok(error instanceof PikkuPlatformServicesOptionError)
        assert.match(
          error.message,
          /typo\.mjs' exports neither createPlatformServices nor serverLifecycle/
        )
        return true
      }
    )
  })
})
