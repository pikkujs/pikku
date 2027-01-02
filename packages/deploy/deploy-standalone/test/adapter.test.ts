import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { StandaloneProviderAdapter, bunCompileArgs } from '../src/index.js'

const baseContext = {
  unit: { name: 'app', role: 'function' },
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

const withFrontend = {
  ...(baseContext as object),
  frontend: { urlPrefix: '/', spaFallback: true },
} as never

describe('StandaloneProviderAdapter frontend serving', () => {
  test('a bun entry without a frontend imports no asset manifest', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      baseContext
    )

    assert.doesNotMatch(source, /frontend-assets/)
    assert.doesNotMatch(source, /staticMounts/)
  })

  test('a bun entry serves the frontend from the embedded asset map', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withFrontend
    )

    assert.match(source, /from '\.\/frontend-assets\.gen\.js'/)
    assert.match(source, /assets:/)
    assert.doesNotMatch(
      source,
      /import\.meta\.url/,
      'an embedded asset has no directory to resolve'
    )
  })

  test('the mount carries the configured prefix and fallback', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource({
      ...(baseContext as object),
      frontend: { urlPrefix: '/app', spaFallback: false },
    } as never)

    assert.match(source, /urlPrefix: '\/app'/)
    assert.match(source, /spaFallback: false/)
  })

  test('a server-rendered frontend hands unclaimed requests to its fetch', () => {
    const adapter = new StandaloneProviderAdapter({})
    const source = adapter.generateEntrySource({
      ...(baseContext as object),
      frontend: { urlPrefix: '/', spaFallback: false, ssr: true },
    } as never)

    assert.ok(adapter.frontends.kinds.includes('ssr'))
    assert.match(
      source,
      /import \{ frontendAssets, frontendServer \} from '\.\/frontend-assets\.gen\.js'/
    )
    assert.match(
      source,
      /frontendFetch: \(request: Request\) => frontendServer\.fetch\(request\)/
    )
  })

  test('a static frontend gets no renderer', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withFrontend
    )

    assert.doesNotMatch(source, /frontendServer|frontendFetch/)
  })

  test('bun externalises the asset manifest so esbuild never parses it', () => {
    // esbuild rejects `with { type: 'file' }` outright; the manifest has to
    // survive to the `bun build --compile` step untouched.
    const externals = new StandaloneProviderAdapter({}).getExternals()

    assert.ok(externals.includes('./frontend-assets.gen.js'))
  })

  test("the inspector's native module is left for bun to embed", () => {
    // esbuild has no loader for the .node file behind it.
    assert.ok(
      new StandaloneProviderAdapter({})
        .getExternals()
        .includes('@ast-grep/napi')
    )
  })
})

/** Runs the entry's own address declaration against a given env and config. */
const listenAddress = (
  source: string,
  env: Record<string, string>,
  config: { hostname?: string }
): string => {
  const declaration = source.match(/const hostname = (.+)$/m)
  assert.ok(declaration, 'the entry declares no listen address')
  assert.ok(
    source.indexOf('const config = await') < declaration.index!,
    'the address is resolved once the config exists'
  )
  return new Function('process', 'config', `return ${declaration[1]}`)(
    { env },
    config
  )
}

describe('StandaloneProviderAdapter listen address', () => {
  const source = () =>
    new StandaloneProviderAdapter({}).generateEntrySource(baseContext)

  test('HOST wins over the configured hostname', () => {
    assert.equal(
      listenAddress(source(), { HOST: '10.0.0.1' }, { hostname: '127.0.0.1' }),
      '10.0.0.1'
    )
  })

  test('the configured hostname applies when HOST is unset or empty', () => {
    for (const env of [{}, { HOST: '' }] as Record<string, string>[]) {
      assert.equal(
        listenAddress(source(), env, { hostname: '127.0.0.1' }),
        '127.0.0.1'
      )
    }
  })

  test('every interface is the default when neither names an address', () => {
    assert.equal(listenAddress(source(), {}, {}), '0.0.0.0')
  })
})

describe('StandaloneProviderAdapter port', () => {
  test('a bun entry listens on 3000 when nothing is configured', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      baseContext
    )

    assert.match(source, /process\.env\.PORT \|\| '3000'/)
  })

  test('the configured port is the default PORT overrides', () => {
    const source = new StandaloneProviderAdapter({
      port: 4740,
    }).generateEntrySource(baseContext)

    assert.match(source, /process\.env\.PORT \|\| '4740'/)
  })
})

test('Bun builds use AOT on the host and named targets unless explicitly disabled', () => {
  const previous = process.env.PIKKU_COMPILE_AOT
  try {
    delete process.env.PIKKU_COMPILE_AOT
    const defaults = bunCompileArgs()
    assert.ok(defaults.includes('--aot'))
    assert.ok(defaults.includes('--compile-autoload-dotenv'))
    assert.ok(defaults.includes('--compile-autoload-bunfig'))
    assert.deepEqual(bunCompileArgs('bun-linux-arm64'), [
      ...defaults,
      '--target=bun-linux-arm64',
    ])
    process.env.PIKKU_COMPILE_AOT = '0'
    assert.deepEqual(bunCompileArgs('bun-linux-arm64'), [
      'build',
      '--compile',
      '--target=bun-linux-arm64',
    ])
  } finally {
    if (previous === undefined) delete process.env.PIKKU_COMPILE_AOT
    else process.env.PIKKU_COMPILE_AOT = previous
  }
})

describe('StandaloneProviderAdapter deploy output', () => {
  const tempDirs: string[] = []

  after(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  const builtUnit = async (options: { withFrontend: boolean }) => {
    const buildDir = await mkdtemp(join(tmpdir(), 'pikku-standalone-'))
    tempDirs.push(buildDir)
    const unitDir = join(buildDir, 'app')
    await mkdir(unitDir, { recursive: true })
    await writeFile(join(unitDir, 'bundle.js'), 'console.log("bundle")')
    if (options.withFrontend) {
      await mkdir(join(unitDir, 'frontend', 'assets'), { recursive: true })
      await writeFile(
        join(unitDir, 'frontend', 'index.html'),
        '<!doctype html>'
      )
      await writeFile(join(unitDir, 'frontend', 'assets', 'app.js'), 'app')
      await writeFile(
        join(unitDir, 'frontend-assets.gen.js'),
        'export const frontendAssets = {}\n'
      )
    }
    return { buildDir, outDir: join(buildDir, 'app-dist') }
  }

  const silentLogger = { info: () => {}, error: () => {} }

  test('ships the frontend beside the bundle', async () => {
    // The node entry resolves its mount directory relative to itself, so the
    // copy has to land in the distributable, not just in the build directory.
    const { buildDir, outDir } = await builtUnit({ withFrontend: true })

    const result = await new StandaloneProviderAdapter({}).deploy({
      buildDir,
      logger: silentLogger,
    })

    assert.equal(result.success, true)
    assert.equal(
      await readFile(join(outDir, 'frontend', 'assets', 'app.js'), 'utf-8'),
      'app'
    )
  })

  test('ships the asset manifest the compile step still has to resolve', async () => {
    // `bun build --compile` follows the import out of the copied bundle, so the
    // manifest has to sit next to it — it was excluded from the esbuild output
    // precisely so it would still be a real file at this point.
    const { buildDir, outDir } = await builtUnit({ withFrontend: true })

    await new StandaloneProviderAdapter().deploy({
      buildDir,
      logger: silentLogger,
    })

    assert.match(
      await readFile(join(outDir, 'frontend-assets.gen.js'), 'utf-8'),
      /frontendAssets/
    )
  })

  test('a project without a frontend copies nothing extra', async () => {
    const { buildDir, outDir } = await builtUnit({ withFrontend: false })

    const result = await new StandaloneProviderAdapter({}).deploy({
      buildDir,
      logger: silentLogger,
    })

    assert.equal(result.success, true)
    assert.equal(existsSync(join(outDir, 'frontend')), false)
    assert.equal(existsSync(join(outDir, 'frontend-assets.gen.js')), false)
    assert.equal(existsSync(join(outDir, 'db')), false)
  })

  test('ships the migrations beside the bundle', async () => {
    // `db migrate` looks for them next to the bundle (or the bun binary, which
    // is compiled into the same directory); a copy left only in the build
    // directory made the artifact report "already up to date" on an empty db.
    const { buildDir, outDir } = await builtUnit({ withFrontend: false })
    await mkdir(join(buildDir, 'app', 'db', 'sqlite'), { recursive: true })
    await writeFile(
      join(buildDir, 'app', 'db', 'sqlite', '0001_init.sql'),
      'create table t (id integer);'
    )

    await new StandaloneProviderAdapter().deploy({
      buildDir,
      logger: silentLogger,
    })

    assert.equal(
      await readFile(join(outDir, 'db', 'sqlite', '0001_init.sql'), 'utf-8'),
      'create table t (id integer);'
    )
  })
})

/**
 * Runs the database-file choice the generated entry makes, rather than reading
 * the source it is written in. Asserting on the text cannot tell a working
 * precedence from one that always takes the same branch.
 */
const chooseDatabaseFile = (source: string, env: NodeJS.ProcessEnv): string => {
  const helper = source.match(/function __pikkuRequireDataDir\(\)[\s\S]*?\n\}/)
  const selection = source.match(
    /const __pikkuDbFile =([\s\S]*?)\n\s*__pikkuMkdirSync/
  )
  assert.ok(helper, 'the entry must define the data-dir helper it calls')
  assert.ok(selection, 'the entry must choose a database file')

  const choose = new Function(
    'process',
    '__pikkuJoin',
    `${helper[0]}\nreturn (${selection[1]})`
  ) as (proc: { env: NodeJS.ProcessEnv }, join: typeof join) => string
  return choose({ env }, join)
}

const withDb = {
  ...(baseContext as object),
  db: {
    engine: 'sqlite' as const,
    coercionImportPath: '../../.pikku/db/coercion.gen.js',
  },
} as never

const withPostgres = {
  ...(baseContext as object),
  db: {
    engine: 'postgres' as const,
    coercionImportPath: '../../.pikku/db/coercion.gen.js',
  },
} as never

const withPostgresNoCoercion = {
  ...(baseContext as object),
  db: { engine: 'postgres' as const },
} as never

const withSqliteNoCoercion = {
  ...(baseContext as object),
  db: { engine: 'sqlite' as const },
} as never

describe('what `db update` compares with', () => {
  test('the entry carries the declared schema and hands it to the command', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource({
      ...(baseContext as object),
      db: {
        engine: 'postgres',
        declaredSchemaImportPath: './declared-schema.gen.json',
      },
    } as never)
    assert.match(
      source,
      /import __pikkuDeclaredSchema from '\.\/declared-schema\.gen\.json'/
    )
    assert.match(source, /declaredSchema: __pikkuDeclaredSchema,/)
  })

  test('nothing is imported when the build has none', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )
    assert.doesNotMatch(source, /__pikkuDeclaredSchema/)
  })
})

describe(`StandaloneProviderAdapter postgres wiring`, () => {
  test('the connection is opened from DATABASE_URL', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )

    assert.match(
      source,
      /import \{ PikkuKysely \} from '@pikku\/kysely-postgres'/
    )
    assert.match(source, /process\.env\.DATABASE_URL/)
  })

  test('a missing DATABASE_URL fails by name rather than by driver error', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )

    assert.match(source, /needs DATABASE_URL set/)
  })

  test('postgres brings none of the sqlite file handling with it', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )

    // PIKKU_DATA_DIR describes where a bundled database file lives. A
    // postgres build has no file, and demanding the variable anyway would
    // refuse to boot over a directory it never reads.
    assert.doesNotMatch(source, /PIKKU_DATA_DIR/)
    assert.doesNotMatch(source, /PIKKU_DATABASE_FILE/)
    assert.doesNotMatch(source, /SqliteKysely/)
  })

  test('the connection is handed to the services factory, opened first', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )

    assert.match(
      source,
      /createSingletonServices\(config, \{[\s\S]*?\n    kysely,/
    )
    assert.ok(
      source.indexOf('new PikkuKysely') <
        source.indexOf('createSingletonServices(config')
    )
  })

  test('the coercion map is applied to the postgres connection too', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )

    // The map comes from db/tables.ts, not from the dialect: an
    // annotated column needs coercing whichever database holds it.
    assert.match(source, /withPlugin\(\s*createCoercionPlugin/)
  })

  test('an app with no coercion map still gets a database', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgresNoCoercion
    )

    // Nothing to coerce is a database with no annotated columns, not a
    // reason to boot the app with no connection at all.
    assert.match(source, /new PikkuKysely/)
    assert.doesNotMatch(source, /createCoercionPlugin/)
    assert.match(source, /\n    kysely,/)
  })

  test('sqlite with no coercion map still gets a database', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withSqliteNoCoercion
    )

    assert.match(source, /SqliteKysely/)
    assert.doesNotMatch(source, /createCoercionPlugin/)
    assert.match(source, /\n    kysely,/)
  })

  test('the pool is closed on shutdown, after the server has stopped', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )

    // A pool closed in beforeStop would be gone while the app's own stop
    // hook and the draining server are still entitled to query it.
    assert.match(source, /afterStop: async \(\) => \{[^}]*__pikkuPg\.close\(\)/)
    assert.doesNotMatch(
      source,
      /beforeStop: async \(\) => \{[^}]*__pikkuPg\.close\(\)/
    )
  })

  test('a sqlite build closes no pool', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.doesNotMatch(source, /__pikkuPg/)
  })
})

describe('StandaloneProviderAdapter database wiring', () => {
  test('the connection is opened before the services that need it', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.ok(
      source.indexOf('createNodeSqliteKysely') <
        source.indexOf('createSingletonServices(config'),
      'a connection built after the factory ran would arrive too late to be used'
    )
  })

  test('the generated coercion map is applied to the connection', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.match(source, /from '\.\.\/\.\.\/\.pikku\/db\/coercion\.gen\.js'/)
    // Without it a `date` column reads back as a string and a `bool` as 0/1,
    // so the deployed app disagrees with `pikku dev` about its own row shapes.
    assert.match(
      source,
      /createCoercionPlugin\(\{ map: __pikkuCoercionMap \}\)/
    )
  })

  test('the database file lives outside the release directory', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.match(source, /PIKKU_DATA_DIR/)
    // A path derived from the bundle's own location would be swapped out —
    // and deleted — by the next release.
    assert.doesNotMatch(
      source,
      /filename: __pikkuJoin\(__pikkuDirname\(process\.execPath/
    )
  })

  test('an explicit database file overrides the data directory', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    // `pikku db migrate` has to open the same file this does; without an
    // override the two can only agree by coincidence.
    assert.equal(
      chooseDatabaseFile(source, {
        PIKKU_DATA_DIR: '/var/lib/pikku',
        PIKKU_DATABASE_FILE: '/srv/shared/app.db',
      }),
      '/srv/shared/app.db',
      'the override has to win over the data directory, not merely be mentioned'
    )
  })

  test('the data directory is used when nothing overrides it', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.equal(
      chooseDatabaseFile(source, { PIKKU_DATA_DIR: '/var/lib/pikku' }),
      join('/var/lib/pikku', 'pikku.db')
    )
  })

  test('a missing data directory fails by name', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.throws(
      () => chooseDatabaseFile(source, {}),
      /Set PIKKU_DATA_DIR to a writable directory/,
      'the error has to name the variable, not surface as a path of undefined'
    )
  })

  test('the directory is created rather than required to exist', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.match(
      source,
      /__pikkuMkdirSync\(__pikkuDirname\(__pikkuDbFile\), \{ recursive: true \}\)/
    )
  })

  test('a database and a frontend do not fight over their path aliases', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource({
      ...(baseContext as object),
      frontend: { urlPrefix: '/', spaFallback: true },
      db: {
        engine: 'sqlite' as const,
        coercionImportPath: './coercion.gen.js',
      },
    } as never)

    // Two imports of node:path are legal; two bindings of one name are not.
    const bound = source.match(/(?:dirname|join) as (\w+)/g) ?? []
    assert.equal(
      new Set(bound).size,
      bound.length,
      `each path helper must bind a distinct name, got ${bound.join(', ')}`
    )
    assert.match(source, /__pikkuJoin\(__pikkuRequireDataDir\(\)/)
  })
})

describe('StandaloneProviderAdapter database wiring (bun)', () => {
  test('a bun entry opens SQLite through the bun driver', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    // node:sqlite is not available inside a compiled bun binary, so reaching
    // for the node factory here produces an artifact that cannot start.
    assert.match(source, /createBunSqliteKysely/)
    assert.doesNotMatch(source, /kysely-node-sqlite/)
  })

  test('a bun entry hands the connection to the services factory', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    assert.match(
      source,
      /createSingletonServices\(config, \{[\s\S]*?\n    kysely,/
    )
  })

  test('a bun entry defines the data-dir helper it calls', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(withDb)

    // Calling it without defining it is a ReferenceError at first boot.
    assert.match(source, /function __pikkuRequireDataDir\(\)/)
  })

  test('a bun entry without a database opens none', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      baseContext
    )

    assert.doesNotMatch(source, /createBunSqliteKysely/)
    assert.doesNotMatch(source, /PIKKU_DATA_DIR/)
  })
})

const withLifecycle = {
  ...(baseContext as object),
  lifecycle: { importPath: './lifecycle.js', variable: 'lifecycle' },
} as never

describe(`StandaloneProviderAdapter server lifecycle`, () => {
  test('an app that declares no lifecycle gets no hook calls', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      baseContext
    )

    assert.doesNotMatch(source, /__pikkuLifecycle/)
    // the exporter is always flushed on the way out, so there is always a hook
    assert.match(
      source,
      /server\.enableExitOnSignals\(\{ afterStop: async \(\) => \{ await __pikkuTelemetry\.close\(\) \} \}\)/
    )
  })

  test('the lifecycle is imported under a reserved name', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withLifecycle
    )

    assert.match(
      source,
      /import \{ lifecycle as __pikkuLifecycle \} from '\.\/lifecycle\.js'/
    )
  })

  test('beforeStart runs after init and before the port opens', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withLifecycle
    )

    const init = source.indexOf('await server.init()')
    const before = source.indexOf('__pikkuLifecycle?.beforeStart?.')
    const start = source.indexOf('await server.start()')

    assert.ok(init !== -1 && before !== -1 && start !== -1)
    assert.ok(
      init < before && before < start,
      'work a hook must finish before the first request has to run before the port opens'
    )
  })

  test('afterStart runs once the server is listening', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withLifecycle
    )

    assert.ok(
      source.indexOf('await server.start()') <
        source.indexOf('__pikkuLifecycle?.afterStart?.')
    )
  })

  test('the hooks are handed the services the app was built with', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withLifecycle
    )

    for (const hook of [
      'beforeStart',
      'afterStart',
      'beforeStop',
      'afterStop',
    ]) {
      assert.match(
        source,
        new RegExp(
          `__pikkuLifecycle\\?\\.${hook}\\?\\.\\(singletonServices\\)`
        ),
        `${hook} must receive singletonServices`
      )
    }
  })

  test('the stop hooks are given to the signal handler that owns shutdown', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withLifecycle
    )

    assert.match(
      source,
      /server\.enableExitOnSignals\(\{ beforeStop:/,
      'a separate signal listener would race the server teardown'
    )
  })

  test('the lifecycle import is optional and never emitted twice', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withLifecycle
    )

    assert.equal(
      source.split('as __pikkuLifecycle').length - 1,
      1,
      'a duplicate binding would not compile'
    )
  })
})

describe(`StandaloneProviderAdapter command line`, () => {
  const generate = (ctx: unknown) =>
    new StandaloneProviderAdapter().generateEntrySource(ctx as never)

  test('argv is parsed before the config factory or the database', () => {
    const source = generate(withDb)

    assert.ok(
      source.indexOf('parseStandaloneCommand') <
        source.indexOf('async function main()'),
      'version and help have to answer on a machine where neither works yet'
    )
    assert.match(source, /if \(__pikkuCommand\.kind === 'exit'\) process\.exit/)
  })

  test('the version reported is the project’s own', () => {
    assert.match(
      generate({ ...(withDb as object), version: '4.5.6' }),
      /version: '4\.5\.6'/
    )
    assert.match(generate(withDb), /version: 'unknown'/)
  })

  test('a command runs against the database the app itself opened', () => {
    const source = generate(withDb)

    assert.ok(
      source.indexOf('const kysely =') <
        source.indexOf('await runStandaloneCommand('),
      'the database is opened first so a migration cannot target another one'
    )
    assert.match(source, /databaseFile: __pikkuDbFile,/)
  })

  test('a completed command returns before a port is bound', () => {
    const source = generate(withDb)
    const dispatch = source.indexOf('await runStandaloneCommand(')

    assert.ok(dispatch < source.indexOf('createSingletonServices(config'))
    assert.match(source, /=== 'done'\) \{\n {4}return\n {2}\}/)
  })

  test('a postgres build closes its pool before the process ends', () => {
    assert.match(
      generate(withPostgres),
      /=== 'done'\) \{\n {4}await __pikkuPg\.close\(\)\n {4}return\n {2}\}/
    )
  })

  test('the postgres command target is handed the live connection', () => {
    assert.match(generate(withPostgres), /sql: __pikkuPg\.sql,/)
  })

  test('migrations are read from the engine directory the build wrote', () => {
    assert.match(
      generate(withDb),
      /resolveMigrationsDir\(__pikkuJoin\(.*, 'db', 'sqlite'\)\)/
    )
    assert.match(
      generate(withPostgres),
      /resolveMigrationsDir\(__pikkuJoin\(.*, 'db', 'postgres'\)\)/
    )
  })

  test('a build with no database announces none and answers no db command', () => {
    const source = generate(baseContext)

    assert.match(source, /hasDb: false,/)
    assert.doesNotMatch(source, /engine:/)
    assert.doesNotMatch(source, /runStandaloneCommand/)
    assert.match(
      source,
      /if \(__pikkuCommand\.kind !== 'serve'\) process\.exit\(0\)/
    )
  })
})

describe('StandaloneProviderAdapter migrations path per runtime', () => {
  test('a compiled bun binary reads them beside the executable', () => {
    // import.meta.url points inside the embedded filesystem, which holds no
    // migrations — the operator unpacked them next to the binary instead.
    assert.match(
      new StandaloneProviderAdapter().generateEntrySource(withDb),
      /resolveMigrationsDir\(__pikkuJoin\(__pikkuDirname\(process\.execPath\), 'db', 'sqlite'\)\)/
    )
  })
})

describe('StandaloneProviderAdapter SQLite extensions', () => {
  const withVec = {
    ...(baseContext as object),
    db: { engine: 'sqlite', sqliteExtensions: ['vec0.dylib'] },
  } as never
  const generate = (ctx: never) =>
    new StandaloneProviderAdapter().generateEntrySource(ctx)

  test('a bun build writes its embedded copies out beside the database', () => {
    const source = generate(withVec)

    assert.match(
      source,
      /import \{ sqliteExtensions as __pikkuEmbeddedSqliteExtensions \} from '\.\/sqlite-extensions\.gen\.js'/
    )
    assert.match(
      source,
      /import \{[^}]*materializeEmbeddedFiles[^}]*\} from '@pikku\/deploy-standalone\/runtime'/
    )
    assert.match(
      source,
      /materializeEmbeddedFiles\(\n\s+__pikkuEmbeddedSqliteExtensions,\n\s+__pikkuJoin\(__pikkuDirname\(__pikkuDbFile\), '\.pikku-sqlite-extensions'\)/
    )
    assert.match(source, /extensions: __pikkuSqliteExtensions,/)
  })

  test('db migrate and backup open the database with the same extensions', () => {
    assert.match(
      generate(withVec),
      /databaseFile: __pikkuDbFile, extensions: __pikkuSqliteExtensions,/
    )
  })

  test('the extensions are bound before the database is opened', () => {
    const source = generate(withVec)
    assert.ok(
      source.indexOf('const __pikkuSqliteExtensions') <
        source.indexOf('const kysely =')
    )
  })

  test('a build with none loads nothing', () => {
    const plain = {
      ...(baseContext as object),
      db: { engine: 'sqlite' },
    } as never
    const source = generate(plain)
    assert.doesNotMatch(source, /__pikkuSqliteExtensions/)
    assert.doesNotMatch(source, /materializeEmbeddedFiles/)
  })

  test('the bun manifest stays out of esbuild', () => {
    assert.ok(
      new StandaloneProviderAdapter()
        .getExternals()
        .includes('./sqlite-extensions.gen.js')
    )
  })

  test('a bun build points bun at its libsqlite3 before opening anything', () => {
    // bun takes a library only before its first open, and then never again.
    const withLibrary = {
      ...(baseContext as object),
      db: {
        engine: 'sqlite',
        sqliteExtensions: ['vec0.dylib'],
        sqliteLibrary: 'libsqlite3.3.53.4.dylib',
      },
    } as never
    const source = generate(withLibrary)

    assert.match(
      source,
      /import \{ sqliteLibrary as __pikkuEmbeddedSqliteLibrary \} from '\.\/sqlite-extensions\.gen\.js'/
    )
    assert.match(
      source,
      /import \{ Database as __pikkuBunDatabase \} from 'bun:sqlite'/
    )
    assert.match(
      source,
      /materializeEmbeddedFiles\(\n\s+\[__pikkuEmbeddedSqliteLibrary\],\n\s+__pikkuJoin\(__pikkuDirname\(__pikkuDbFile\), '\.pikku-sqlite-extensions'\)/
    )
    const swap = source.indexOf('__pikkuBunDatabase.setCustomSQLite(')
    assert.ok(swap > 0)
    assert.ok(swap < source.indexOf('const __pikkuSqliteExtensions'))
    assert.ok(swap < source.indexOf('const kysely ='))
  })

  test('a library with no extensions is still swapped in', () => {
    const libraryOnly = {
      ...(baseContext as object),
      db: { engine: 'sqlite', sqliteLibrary: 'libsqlite3.dylib' },
    } as never
    const source = generate(libraryOnly)

    assert.match(source, /__pikkuBunDatabase\.setCustomSQLite\(/)
    assert.match(
      source,
      /import \{[^}]*materializeEmbeddedFiles[^}]*\} from '@pikku\/deploy-standalone\/runtime'/
    )
    assert.doesNotMatch(source, /__pikkuSqliteExtensions/)
  })
})

describe(`StandaloneProviderAdapter trigger source store`, () => {
  test('an app with a database gets the Kysely store, falling back to memory', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      withPostgres
    )

    assert.match(source, /new KyselyTriggerSourceStore\(kysely\)/)
    assert.match(source, /new InMemoryTriggerSourceStore\(\)/)
    assert.match(source, /\n\s+triggerSourceStore,\n/)
  })

  test('an app without a database gets the in-memory store', () => {
    const source = new StandaloneProviderAdapter({}).generateEntrySource(
      baseContext
    )

    assert.match(source, /new InMemoryTriggerSourceStore\(\)/)
    assert.doesNotMatch(source, /KyselyTriggerSourceStore/)
  })
})

describe('StandaloneProviderAdapter runtime telemetry', () => {
  const generate = (ctx: unknown) =>
    new StandaloneProviderAdapter({}).generateEntrySource(ctx as never)

  test('telemetry is built from the environment, before the database and the services', () => {
    const source = generate(withDb)
    const telemetry = source.indexOf('createRuntimeTelemetry(')
    assert.ok(telemetry > 0)
    assert.ok(telemetry < source.indexOf('createBunSqliteKysely({'))
    assert.ok(telemetry < source.indexOf('createSingletonServices('))
    assert.match(
      source,
      /createRuntimeTelemetry } from '@pikku\/deploy-standalone\/runtime'/
    )
    assert.doesNotMatch(source, /from '@pikku\/otel'/)
    assert.match(source, /AsyncLocalStorage as __pikkuAsyncLocalStorage/)
  })

  test('only a serve run traces; commands get PIKKU_TELEMETRY=0', () => {
    const source = generate(baseContext)
    assert.match(
      source,
      /createRuntimeTelemetry\(__pikkuCommand\.kind === 'serve' \? process\.env : \{ PIKKU_TELEMETRY: '0' \}/
    )
  })

  test('only an app requiring live runs gets a publisher, connected before telemetry starts', () => {
    assert.doesNotMatch(generate(baseContext), /publishRuns:/)
    const source = generate({
      ...(baseContext as object),
      requiredServices: new Set(['otlpLive']),
    })
    assert.match(
      source,
      /publishRuns: \(topic, batch\) => eventHub.publish\(topic, batch\)/
    )
    assert.ok(
      source.indexOf('const { eventHub }') <
        source.indexOf('createRuntimeTelemetry(')
    )
    assert.match(source, /otlpLive: __pikkuTelemetry.otlpLive/)
  })

  test('metrics and analytics are available at startup and during invocation', () => {
    const source = generate(baseContext)
    assert.match(source, /metrics: __pikkuTelemetry\.metrics,/)
    assert.match(source, /analyticsSinks: __pikkuAnalyticsSinks,/)
    assert.ok(
      source.indexOf('createAnalyticsSinks()') <
        source.indexOf('createSingletonServices(')
    )
    assert.match(
      source,
      /Object\.assign\(singletonServices, \{ metrics: __pikkuTelemetry\.metrics, analyticsSinks: __pikkuAnalyticsSinks, \.\.\.eventHubServices \}\)/
    )
  })

  test('refuses to boot with analytics sinks and no declared events, after the app registered its sinks', () => {
    const source = generate(baseContext)
    assert.match(
      source,
      /import \{ assertAnalyticsSinksDeclared, createAnalyticsSinks \} from '@pikku\/core\/analytics'/
    )
    const check = source.indexOf(
      'assertAnalyticsSinksDeclared(__pikkuAnalyticsSinks)'
    )
    assert.ok(check > source.indexOf('Object.assign(singletonServices'))
    assert.ok(check < source.indexOf('new PikkuBunServer('))
    assert.ok(source.indexOf(`import '${baseContext.bootstrapPath}'`) < check)
  })

  test('the logger the server and services use is the telemetry logger', () => {
    const source = generate(baseContext)
    assert.match(source, /const logger = __pikkuTelemetry\.logger/)
    assert.match(source, /const baseLogger = new ConsoleLogger\(\)/)
    assert.match(
      source,
      /tracer: __pikkuTelemetry\.tracer \} : \{\}\),\n/,
      'the tracer reaches createSingletonServices unless telemetry is off'
    )
  })

  test('the sqlite factory gets the tracer and currentTrace only when exporting', () => {
    const source = generate(withDb)
    assert.match(source, /\.\.\.__pikkuTracing,/)
    assert.match(source, /const __pikkuTracing = __pikkuTelemetry\.enabled/)
    assert.match(source, /currentTrace: __pikkuTelemetry\.currentTrace/)
    assert.match(source, /recordSqlText: __pikkuTelemetry\.recordSqlText/)
  })

  test('the postgres connection gets the same tracing options', () => {
    const source = generate(withPostgres)
    assert.match(
      source,
      /new PikkuKysely\(logger, __pikkuDbUrl, undefined, undefined, __pikkuTracing\)/
    )
  })

  test('the exporter is flushed and closed after every other stop hook', () => {
    const source = generate(withPostgres)
    const close = source.indexOf('await __pikkuTelemetry.close()')
    assert.ok(close > source.indexOf('await __pikkuPg.close()'))
    assert.match(source, /enableExitOnSignals\(\{ afterStop:/)
  })

  test('a fatal error is logged on the base logger, which exists before main runs', () => {
    assert.match(generate(baseContext), /baseLogger\.error\('Fatal: '/)
  })
})

describe(`StandaloneProviderAdapter workflow service`, () => {
  const entry = (context: never) =>
    new StandaloneProviderAdapter({}).generateEntrySource(context)

  test('a postgres app persists runs, with the run service for the console', () => {
    const source = entry(withPostgres)

    assert.match(
      source,
      /import \{ PgKyselyWorkflowService, PgKyselyWorkflowRunService, PgKyselyLeaseService \} from '@pikku\/kysely-postgres'/
    )
    assert.match(source, /= new PgKyselyLeaseService\(kysely\)/)
    assert.match(
      source,
      /new PgKyselyWorkflowService\(kysely, \{ leaseService \}\)/
    )
    assert.match(source, /new PgKyselyWorkflowRunService\(kysely\)/)
    assert.match(source, /\n\s+workflowRunService,\n/)
  })

  test('a sqlite app persists runs', () => {
    const source = entry(withDb)

    assert.match(source, /= new KyselyLeaseService\(kysely\)/)
    assert.match(
      source,
      /new KyselyWorkflowService\(kysely, \{ leaseService \}\)/
    )
    assert.match(source, /new KyselyWorkflowRunService\(kysely\)/)
  })

  test('leases fall back to memory when their table is not migrated', () => {
    const source = entry(withDb)

    assert.match(source, /Workflow leases falling back to memory/)
    assert.match(source, /leaseService = new InMemoryLeaseService\(\)/)
    assert.ok(
      source.indexOf('await leaseService.init()') <
        source.indexOf('new KyselyWorkflowService(')
    )
  })

  test('falls back to memory when the tables are not migrated', () => {
    const source = entry(withSqliteNoCoercion)

    assert.match(source, /Workflow service falling back to memory/)
    assert.match(source, /workflowRunService = inMemory/)
  })

  test('an app without a database keeps the in-memory service for both names', () => {
    const source = entry(baseContext)

    assert.match(
      source,
      /const workflowService = new InMemoryWorkflowService\(\)/
    )
    assert.match(source, /const workflowRunService = workflowService/)
    assert.doesNotMatch(source, /KyselyWorkflow/)
  })

  test('recovery starts after the server is listening', () => {
    for (const context of [withDb, withPostgres, baseContext as never]) {
      const source = entry(context)
      assert.ok(
        source.indexOf('await server.start()') <
          source.indexOf('workflowService?.startRecovery?.('),
        'startRecovery must follow server.start()'
      )
    }
  })
})

describe('StandaloneProviderAdapter redeploy', () => {
  const tempDirs: string[] = []

  after(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("never builds from an earlier run's output", async () => {
    const buildDir = await mkdtemp(join(tmpdir(), 'pikku-standalone-redeploy-'))
    tempDirs.push(buildDir)
    await mkdir(join(buildDir, 'app'), { recursive: true })
    await mkdir(join(buildDir, 'app-dist'), { recursive: true })
    await writeFile(join(buildDir, 'app-dist', 'bundle.js'), '// stale')

    const result = await new StandaloneProviderAdapter({}).deploy({
      buildDir,
      logger: { info() {}, error() {} },
    })

    assert.equal(result.success, false)
    assert.deepEqual(result.errors, [
      { step: 'build', error: 'No bundle found' },
    ])
    assert.equal(existsSync(join(buildDir, 'app-dist-dist')), false)
  })

  test('the bundling pass is told to build for production', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pikku-standalone-define-'))
    tempDirs.push(dir)
    await writeFile(join(dir, 'entry.js'), 'console.log(process.env.NODE_ENV)')
    const define = new StandaloneProviderAdapter({}).getDefine()

    const bundled = execFileSync(
      'bun',
      [
        'build',
        ...Object.entries(define).flatMap(([name, value]) => [
          '--define',
          `${name}=${value}`,
        ]),
        join(dir, 'entry.js'),
      ],
      { encoding: 'utf-8' }
    )

    assert.match(bundled, /console\.log\("production"\)/)
  })

  test('a split bundle ships its chunks and stays split in the binary', async () => {
    const buildDir = await mkdtemp(join(tmpdir(), 'pikku-standalone-split-'))
    tempDirs.push(buildDir)
    await mkdir(join(buildDir, 'app'), { recursive: true })
    await mkdir(join(buildDir, 'app-dist'), { recursive: true })
    await writeFile(join(buildDir, 'app-dist', 'bundle.chunk-old.js'), '// old')
    await writeFile(
      join(buildDir, 'app', 'bundle.js'),
      `const lazy = await import('./bundle.chunk-new.js')
process.stdout.write(lazy.url === import.meta.url ? 'merged' : 'split')`
    )
    await writeFile(
      join(buildDir, 'app', 'bundle.chunk-new.js'),
      'export const url = import.meta.url'
    )

    const result = await new StandaloneProviderAdapter({}).deploy({
      buildDir,
      logger: { info() {}, error() {} },
    })

    assert.deepEqual(result.errors, [])
    assert.equal(
      existsSync(join(buildDir, 'app-dist', 'bundle.chunk-new.js')),
      true
    )
    assert.equal(
      existsSync(join(buildDir, 'app-dist', 'bundle.chunk-old.js')),
      false
    )
    assert.equal(
      execFileSync(join(buildDir, 'app-dist', 'app'), {
        encoding: 'utf-8',
        timeout: 10_000,
      }),
      'split'
    )
  })

  test('the binary reads production whatever it is run with', async () => {
    const buildDir = await mkdtemp(join(tmpdir(), 'pikku-standalone-env-'))
    tempDirs.push(buildDir)
    await mkdir(join(buildDir, 'app'), { recursive: true })
    await writeFile(
      join(buildDir, 'app', 'bundle.js'),
      'process.stdout.write(String(process.env.NODE_ENV))'
    )

    const result = await new StandaloneProviderAdapter({}).deploy({
      buildDir,
      logger: { info() {}, error() {} },
    })

    assert.deepEqual(result.errors, [])
    assert.equal(
      execFileSync(join(buildDir, 'app-dist', 'app'), {
        env: { ...process.env, NODE_ENV: 'development' },
        encoding: 'utf-8',
        timeout: 10_000,
      }),
      'production'
    )
  })
})

describe('StandaloneProviderAdapter content', () => {
  const withContent = {
    ...(baseContext as object),
    content: {
      uploadUrlPrefix: '/upload',
      assetUrlPrefix: '/assets',
      sizeLimit: '5mb',
    },
  } as never
  const generate = (ctx: never) =>
    new StandaloneProviderAdapter({}).generateEntrySource(ctx)

  test('a project with content gets a LocalContent handed to the app and the server', () => {
    const source = generate(withContent)

    assert.match(
      source,
      /import \{ LocalContent \} from '@pikku\/core\/services\/local-content'/
    )
    assert.match(source, /uploadUrlPrefix: "\/upload"/)
    assert.match(source, /assetUrlPrefix: "\/assets"/)
    assert.match(source, /sizeLimit: "5mb"/)
    assert.match(
      source,
      /new LocalContent\(__pikkuContentConfig, logger, \(await new LocalSecretService\(\)\.getSecret\('PIKKU_CONTENT_SIGNING_KEY'\)\)\.reveal\(\)\)/
    )
    assert.match(source, /content: __pikkuLocalContent \}/)
    assert.match(source, /content: __pikkuContentConfig/)
  })

  test('the service and handler share one signer loaded at startup', () => {
    const source = generate(withContent)

    assert.ok(
      source.includes(
        "new LocalContent(__pikkuContentConfig, logger, (await new LocalSecretService().getSecret('PIKKU_CONTENT_SIGNING_KEY')).reveal())"
      )
    )
    assert.doesNotMatch(source, /Buffer.from\(JSON.stringify\(payload\)\)/)
    assert.match(source, /localContent: __pikkuLocalContent/)
    assert.doesNotMatch(source, /Ephemeral|randomBytes/)
  })

  test('files are kept under the data directory, which the build requires', () => {
    const source = generate(withContent)

    assert.match(
      source,
      /localFileUploadPath: .*__pikkuJoin\(__pikkuRequireDataDir\(\), 'content'\)/
    )
    assert.match(source, /function __pikkuRequireDataDir\(\)/)
    assert.doesNotMatch(source, /PIKKU_DATABASE_FILE/)
  })

  test('an app that sets content in its config keeps it', () => {
    const source = generate(withContent)

    assert.match(source, /\.\.\.__pikkuContentOptions,/)
    assert.ok(
      source.includes(
        '__pikkuContentOptions?.localFileUploadPath ?? __pikkuContentOptions?.contentPath ??'
      )
    )
  })

  test('a host supplies the authoritative secret service or replaces local content entirely', () => {
    const source = generate({
      ...(withContent as object),
      platformServices: { importPath: './platform.gen.js' },
    } as never)

    assert.ok(
      source.includes('(platformServices as any).content ? undefined : {')
    )
    assert.ok(
      source.includes(
        "(platformServices as any).secrets ?? new LocalSecretService()).getSecret('PIKKU_CONTENT_SIGNING_KEY')"
      )
    )
    assert.ok(source.includes('hostname, content: __pikkuContentConfig'))
    assert.ok(
      source.indexOf('{ content: __pikkuLocalContent }') <
        source.indexOf('    ...platformServices,')
    )
  })

  test('a project without content builds none', () => {
    const source = generate(baseContext)

    assert.doesNotMatch(source, /LocalContent/)
    assert.doesNotMatch(source, /__pikkuContent/)
  })
})
