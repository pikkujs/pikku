import { describe, test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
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
  let host: string

  beforeEach(() => {
    // Outside any node_modules ancestry, so the project-only lookup cannot see
    // the workspace's packages and a CLI-install fallback is really exercised.
    root = mkdtempSync(join(realpathSync(tmpdir()), 'platform-build-'))
    writeFileSync(join(root, 'package.json'), '{"name":"app","type":"module"}')
    host = mkdtempSync(join(realpathSync(tmpdir()), 'platform-host-'))
  })
  afterEach(() => {
    for (const dir of [root, host])
      rmSync(dir, { recursive: true, force: true })
  })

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

  const cached = /host-modules\/@host\/addon\/[0-9a-f]{8}\/dist\/platform\.mjs$/

  /** An add-on in the host's own tree, with a core of its own beside it. */
  const hostAddon = (
    core: string | undefined,
    files: Record<string, string> = {}
  ) => {
    const project = join(root, 'node_modules', '@pikku', 'core')
    fakeCore(project, '0.12.200')
    writeFileSync(join(project, 'lifecycle.js'), "export const of = 'project'")
    const addon = join(host, 'addon')
    pkg(
      addon,
      {
        name: '@host/addon',
        type: 'module',
        peerDependencies: { '@pikku/core': '^0.12.150' },
      },
      {
        'dist/platform.js': `import { of } from '@pikku/core/lifecycle'
import old from 'old'
export const createPlatformServices = () => ({ of, old })\n`,
      }
    )
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(addon, name), content)
    }
    pkg(
      join(addon, 'node_modules', 'old'),
      { name: 'old', main: 'index.js' },
      {
        'index.js':
          "module.exports = [require('path').sep, typeof __dirname, typeof __filename]",
      }
    )
    if (core) {
      const own = join(addon, 'node_modules', '@pikku', 'core')
      fakeCore(own, core)
      writeFileSync(join(own, 'lifecycle.js'), "export const of = 'host'")
    }
    return join(addon, 'dist', 'platform.js')
  }

  for (const [name, core] of [
    ['with another @pikku/core', '0.12.100'],
    ['with no @pikku/core', undefined],
  ] as const) {
    test(`a module from a host ${name} runs on the project's`, async () => {
      const [path] = resolveBuildPlatformServices([hostAddon(core)], root)
      assert.ok(path!.startsWith(join(root, 'node_modules/.cache/pikku')))
      assert.match(path!, cached)
      const { createPlatformServices } = await import(path!)
      assert.deepEqual(createPlatformServices(), {
        of: 'project',
        old: [sep, 'string', 'string'],
      })
    })
  }

  test("a module that needs a newer @pikku/core than the project's is refused", () => {
    const path = hostAddon('0.13.0', {
      'package.json': JSON.stringify({
        name: '@host/addon',
        type: 'module',
        peerDependencies: { '@pikku/core': '^0.12.201' },
      }),
    })
    assert.throws(
      () => resolveBuildPlatformServices([path], root),
      /needs @pikku\/core \^0\.12\.201, and this project has 0\.12\.200/
    )
  })

  test('a module linked from a workspace is not held to a workspace range', () => {
    const path = hostAddon('0.13.0', {
      'package.json': JSON.stringify({
        name: '@host/addon',
        type: 'module',
        peerDependencies: { '@pikku/core': 'workspace:*' },
      }),
    })
    assert.match(resolveBuildPlatformServices([path], root)[0]!, cached)
  })

  test('a linked add-on is judged by the core beside its real files', async () => {
    fakeCore(join(root, 'node_modules', '@pikku', 'core'), '0.12.200')
    writeFileSync(
      join(root, 'node_modules', '@pikku', 'core', 'lifecycle.js'),
      "export const of = 'project'"
    )
    const own = join(host, 'node_modules', '@pikku', 'core')
    fakeCore(own, '0.12.100')
    writeFileSync(join(own, 'lifecycle.js'), "export const of = 'host'")
    const addon = join(host, 'addon')
    pkg(
      addon,
      {
        name: '@host/linked',
        type: 'module',
        exports: { '.': { import: './platform.js' } },
      },
      {
        'platform.js':
          "import { of } from '@pikku/core/lifecycle'\nexport const createPlatformServices = () => ({ of })\n",
      }
    )
    mkdirSync(join(root, 'node_modules', '@host'), { recursive: true })
    symlinkSync(addon, join(root, 'node_modules', '@host', 'linked'), 'dir')
    const [path] = resolveBuildPlatformServices(['@host/linked'], root)
    const { createPlatformServices } = await import(path!)
    assert.deepEqual(createPlatformServices(), { of: 'project' })
  })

  test('two installations of one package do not overwrite each other', async () => {
    fakeCore(join(root, 'node_modules', '@pikku', 'core'), '0.12.200')
    const install = (name: string) => {
      const dir = join(host, name)
      pkg(
        dir,
        { name: '@host/addon', type: 'module' },
        {
          'platform.js': `import '@pikku/core/lifecycle'\nexport const from = '${name}'\n`,
        }
      )
      return join(dir, 'platform.js')
    }
    const paths = resolveBuildPlatformServices(
      [install('one'), install('two')],
      root
    )
    const loaded = await Promise.all(paths.map((path) => import(path)))
    assert.deepEqual(
      loaded.map(({ from }) => from),
      ['one', 'two']
    )
  })

  test("a module built for an older @pikku/core than the project's says to update it", () => {
    const path = hostAddon('0.12.100', {
      'package.json': JSON.stringify({
        name: '@host/addon',
        type: 'module',
        peerDependencies: { '@pikku/core': '<0.12.150' },
      }),
    })
    assert.throws(
      () => resolveBuildPlatformServices([path], root),
      /needs @pikku\/core <0\.12\.150, and this project has 0\.12\.200\. Update '/
    )
  })

  test("a module's Bun imports do not stop it being inspected", () => {
    fakeCore(join(root, 'node_modules', '@pikku', 'core'), '0.12.200')
    writeFileSync(
      join(host, 'sqlite.mjs'),
      "import { Database } from 'bun:sqlite'\nexport const createPlatformServices = () => ({ Database })\n"
    )
    assert.deepEqual(
      resolveBuildPlatformServices([join(host, 'sqlite.mjs')], root),
      [join(host, 'sqlite.mjs')]
    )
  })

  test('a module that cannot be bundled is refused, saying why', () => {
    const path = hostAddon('0.12.100', {
      'dist/platform.js':
        "import 'missing'\nexport { of } from '@pikku/core/lifecycle'\n",
    })
    assert.throws(
      () => resolveBuildPlatformServices([path], root),
      /could not be bundled .*Could not resolve "missing"/s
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
