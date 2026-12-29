/**
 * Standalone provider adapter for the Pikku deploy pipeline.
 *
 * Produces a self-contained distributable directory:
 *
 *   {app-name}/
 *   ├── bundle.js            # the bundle (all deps inlined)
 *   ├── bundle.chunk-*.js    # lazily imported code, with `deploy.splitting`
 *   ├── config/              # user config (env, secrets, etc.)
 *
 * Runs on `@pikku/bun-server` (Bun.serve, native WebSockets) and compiles the
 * bundle into a single self-contained executable via `bun build --compile --aot`.
 * No runtime needed on the target host.
 */
import { bunCompileArgs } from './bun-compile.js'
import type { EntryGenerationContext, ProviderAdapter } from '@pikku/deploy'
import {
  entryLifecycleVariable,
  nodeBuiltinExternals,
  SERVER_READY_MARKER,
} from '@pikku/deploy'

/**
 * Directory the built frontend is copied to, both inside the unit and beside
 * the shipped bundle.
 */
export const STANDALONE_FRONTEND_DIR = 'frontend'

/**
 * Module the bun entry imports its embedded assets from. It stays out of the
 * esbuild bundle — esbuild rejects the `with { type: 'file' }` attribute the
 * manifest is built on — and is resolved by `bun build --compile` instead.
 */
export const STANDALONE_FRONTEND_MANIFEST = './frontend-assets.gen.js'

/**
 * Where the build staged the loadable SQLite extensions, and the module that
 * embeds them for bun — both written by the CLI beside the unit's bundle.
 * The node entry loads the libraries from the directory beside itself; the bun
 * one imports the manifest, which, like the frontend's, stays out of esbuild.
 */
export const STANDALONE_EMBEDDED_DIR = 'embedded'
export const STANDALONE_EMBEDDED_MANIFEST = './embedded-files.gen.js'

export const STANDALONE_SQLITE_EXTENSIONS_DIR = 'sqlite-extensions'
export const STANDALONE_SQLITE_EXTENSIONS_MANIFEST =
  './sqlite-extensions.gen.js'

/**
 * Where a bun binary writes its embedded extensions out to, beside the
 * database. SQLite cannot load a library from inside the binary, and this is
 * the one directory the operator has already said is writable and kept.
 */
const EXTRACTED_EXTENSIONS_DIR = '.pikku-sqlite-extensions'

const hasSqliteExtensions = (
  db: EntryGenerationContext['db']
): db is NonNullable<EntryGenerationContext['db']> =>
  db?.engine === 'sqlite' && (db.sqliteExtensions?.length ?? 0) > 0

/** Only a bun build is handed one; see ProviderAdapter.bundlesSqliteLibrary. */
const hasSqliteLibrary = (
  db: EntryGenerationContext['db']
): db is NonNullable<EntryGenerationContext['db']> =>
  db?.engine === 'sqlite' && Boolean(db.sqliteLibrary)

/**
 * Builds the runtime telemetry from `PIKKU_OTLP_*` before anything that logs or
 * queries is built, so the logger, the database and the services all share it.
 *
 * Only a `serve` run traces: `migrate` and the other commands get
 * `PIKKU_TELEMETRY=0`, which is the inert case, so a one-shot command never opens a
 * connection or starts the metrics sampler. The context storage is what lets a
 * query's span find the function span that is running it; core takes it as an
 * argument because it never imports `node:async_hooks` itself.
 */
const telemetryLines = (ctx: EntryGenerationContext): string[] => [
  `  const __pikkuTelemetry = createRuntimeTelemetry(__pikkuCommand.kind === 'serve' ? process.env : { PIKKU_TELEMETRY: '0' }, {`,
  `    logger: baseLogger,`,
  `    serviceName: '${ctx.unit.name.replace(/'/g, "\\'")}',`,
  `    version: '${(ctx.version ?? 'unknown').replace(/'/g, "\\'")}',`,
  ...(ctx.requiredServices?.has('otlpLive')
    ? ['    publishRuns: (topic, batch) => eventHub.publish(topic, batch),']
    : []),
  `    contextStorage: __pikkuAsContextStorage(new __pikkuAsyncLocalStorage()),`,
  `  })`,
  `  const logger = __pikkuTelemetry.logger`,
  `  // Handed to the Kysely factory only when exporting: a disabled run keeps the plain dialect.`,
  `  const __pikkuTracing = __pikkuTelemetry.enabled`,
  `    ? {`,
  `        tracer: __pikkuTelemetry.tracer,`,
  `        currentTrace: __pikkuTelemetry.currentTrace,`,
  `        recordSqlText: __pikkuTelemetry.recordSqlText,`,
  `      }`,
  `    : {}`,
]

/**
 * Lines every standalone entry ends with, whatever the runtime.
 *
 * The ready line is the handshake a parent process — `pikku dev --spawn`, or
 * the desktop shell that runs this binary as a sidecar — blocks on. It carries
 * `server.port` rather than the requested port because a shell passes `PORT=0`:
 * picking a free port in the parent and handing it down races anything else
 * that binds it in between, so the server binds first and reports back.
 */
const sidecarHandshakeLines = (): string[] => [
  `  watchParentProcess()`,
  `  console.log(\`${SERVER_READY_MARKER} on http://\${hostname}:\${server.port}\`)`,
]

/**
 * The runtime helpers the entry imports. The database ones are left out of a
 * build with no database, so the bundle carries no migrator it can never run.
 */
const runtimeImport = (ctx: EntryGenerationContext): string => {
  const names = ['watchParentProcess', 'parseStandaloneCommand']
  if (ctx.db) names.push('runStandaloneCommand', 'resolveMigrationsDir')
  if (hasSqliteExtensions(ctx.db) || hasSqliteLibrary(ctx.db)) {
    names.push('materializeEmbeddedFiles')
  }
  return `import { ${names.join(', ')} } from '@pikku/deploy-standalone/runtime'`
}

/**
 * Environment variable naming the directory the SQLite file lives in.
 *
 * The database has to outlive a release. A deploy that swaps the artifact
 * directory would take the database with it if the file sat beside the bundle,
 * so the path comes from the environment and points somewhere the operator
 * keeps stable across releases, rather than being derived from the bundle's own
 * location the way the frontend directory is.
 */
const DATA_DIR_VAR = 'PIKKU_DATA_DIR'

/**
 * Full override for the database file, for when it must match a path something
 * else already decided — notably `pikku db migrate`, which has to open the same
 * file this opens or the app runs against an unmigrated database.
 */
const DATABASE_FILE_VAR = 'PIKKU_DATABASE_FILE'

const DEFAULT_DATABASE_FILENAME = 'pikku.db'

/** The dialect factory the entry opens SQLite with: `bun:sqlite`. */
const SQLITE_FACTORY = {
  specifier: '@pikku/kysely-bun-sqlite',
  fn: 'createBunSqliteKysely',
} as const

/**
 * The environment variable a Postgres build reads its connection string from.
 *
 * The same name every other pikku host uses, so an artifact dropped onto a
 * machine that already runs a pikku app needs no new variable.
 */
const DATABASE_URL_VAR = 'DATABASE_URL'

/** Imports the coercion plugin, for an app that generated a map. */
const coercionImportLines = (coercionImportPath: string): string[] => [
  `import { createCoercionPlugin } from '@pikku/kysely'`,
  `import { coercionMap as __pikkuCoercionMap } from '${coercionImportPath}'`,
]

/** Imports a database-backed entry needs on top of the common set. */
const dbImportLines = (
  db: NonNullable<EntryGenerationContext['db']>
): string[] => [
  ...(db.declaredSchemaImportPath
    ? [
        `import __pikkuDeclaredSchema from '${db.declaredSchemaImportPath}' with { type: 'json' }`,
      ]
    : []),
  ...(db.engine === 'sqlite'
    ? [
        `import { ${SQLITE_FACTORY.fn} } from '${SQLITE_FACTORY.specifier}'`,
        `import { mkdirSync as __pikkuMkdirSync } from 'node:fs'`,
        ...(hasSqliteExtensions(db)
          ? [
              `import { sqliteExtensions as __pikkuEmbeddedSqliteExtensions } from '${STANDALONE_SQLITE_EXTENSIONS_MANIFEST}'`,
            ]
          : []),
        ...(hasSqliteLibrary(db)
          ? [
              `import { sqliteLibrary as __pikkuEmbeddedSqliteLibrary } from '${STANDALONE_SQLITE_EXTENSIONS_MANIFEST}'`,
              `import { Database as __pikkuBunDatabase } from 'bun:sqlite'`,
            ]
          : []),
      ]
    : [`import { PikkuKysely } from '@pikku/kysely-postgres'`]),
  ...(db.coercionImportPath ? coercionImportLines(db.coercionImportPath) : []),
]

/**
 * The trigger-source store the admin addon and the webhook source runner read.
 * Database-backed when the app has one, dropped back to memory when its table
 * is not migrated yet, so those functions work rather than throw.
 */
const triggerSourceStoreLines = (hasDb: boolean): string[] =>
  hasDb
    ? [
        `  let triggerSourceStore: InMemoryTriggerSourceStore | KyselyTriggerSourceStore = new KyselyTriggerSourceStore(kysely)`,
        `  try {`,
        `    await triggerSourceStore.init()`,
        `  } catch (error) {`,
        `    logger.warn(\`Trigger source store falling back to memory: \${error instanceof Error ? error.message : String(error)}\`)`,
        `    triggerSourceStore = new InMemoryTriggerSourceStore()`,
        `  }`,
      ]
    : [`  const triggerSourceStore = new InMemoryTriggerSourceStore()`]

/**
 * Where each engine's workflow services and the lease service fencing its runs
 * live. SQLite adds nothing to the base; Postgres judges leases on its own clock.
 */
const workflowServiceImport = (
  engine: 'sqlite' | 'postgres'
): {
  line: string
  service: string
  runService: string
  leaseService: string
} =>
  engine === 'sqlite'
    ? {
        line: `import { KyselyWorkflowService, KyselyWorkflowRunService, KyselyLeaseService } from '@pikku/kysely'`,
        service: 'KyselyWorkflowService',
        runService: 'KyselyWorkflowRunService',
        leaseService: 'KyselyLeaseService',
      }
    : {
        line: `import { PgKyselyWorkflowService, PgKyselyWorkflowRunService, PgKyselyLeaseService } from '@pikku/kysely-postgres'`,
        service: 'PgKyselyWorkflowService',
        runService: 'PgKyselyWorkflowRunService',
        leaseService: 'PgKyselyLeaseService',
      }

/**
 * The workflow service the entry runs on. Database-backed when the app has one,
 * so runs survive a restart, and dropped back to memory when its tables are not
 * migrated yet. The console reads runs through `workflowRunService`, which a
 * database-backed service does not implement itself; the in-memory one does.
 *
 * Its leases live in the same database, so a second process on it cannot run a
 * run or step this one holds; without their table the runs still persist,
 * unfenced, on in-memory leases.
 */
const workflowServiceLines = (db: EntryGenerationContext['db']): string[] => {
  if (!db) {
    return [
      `  const workflowService = new InMemoryWorkflowService()`,
      `  const workflowRunService = workflowService`,
      `  workflowService.wireQueueWorkers()`,
    ]
  }
  const { service, runService, leaseService } = workflowServiceImport(db.engine)
  return [
    `  let leaseService: InMemoryLeaseService | ${leaseService} = new ${leaseService}(kysely)`,
    `  try {`,
    `    await leaseService.init()`,
    `  } catch (error) {`,
    `    logger.warn(\`Workflow leases falling back to memory: \${error instanceof Error ? error.message : String(error)}\`)`,
    `    leaseService = new InMemoryLeaseService()`,
    `  }`,
    `  let workflowService: InMemoryWorkflowService | ${service} = new ${service}(kysely, { leaseService })`,
    `  let workflowRunService: InMemoryWorkflowService | ${runService} = new ${runService}(kysely)`,
    `  try {`,
    `    await workflowService.init()`,
    `  } catch (error) {`,
    `    logger.warn(\`Workflow service falling back to memory: \${error instanceof Error ? error.message : String(error)}\`)`,
    `    const inMemory = new InMemoryWorkflowService()`,
    `    workflowService = inMemory`,
    `    workflowRunService = inMemory`,
    `  }`,
    `  workflowService.wireQueueWorkers()`,
  ]
}

/**
 * Opens the database before services are built, so `createSingletonServices`
 * receives `kysely` exactly as a hosted runtime would hand it over.
 *
 * Creating the directory rather than requiring it is deliberate: the artifact
 * is expected to start on a machine where nothing has run yet, and a missing
 * parent directory is the difference between a first boot that works and one
 * that needs a documented mkdir nobody reads.
 */
const dbSetupLines = (
  db: NonNullable<EntryGenerationContext['db']>
): string[] => {
  const plugins = db.coercionImportPath
    ? `[createCoercionPlugin({ map: __pikkuCoercionMap })]`
    : `[]`

  if (db.engine === 'sqlite') {
    return [
      `  const __pikkuDbFile = process.env.${DATABASE_FILE_VAR}`,
      `    ? process.env.${DATABASE_FILE_VAR}`,
      `    : __pikkuJoin(__pikkuRequireDataDir(), '${DEFAULT_DATABASE_FILENAME}')`,
      `  __pikkuMkdirSync(__pikkuDirname(__pikkuDbFile), { recursive: true })`,
      ...sqliteExtensionLines(db),
      `  const kysely = ${SQLITE_FACTORY.fn}({`,
      `    filename: __pikkuDbFile,`,
      `    plugins: ${plugins},`,
      `    ...__pikkuTracing,`,
      ...(hasSqliteExtensions(db)
        ? [`    extensions: __pikkuSqliteExtensions,`]
        : []),
      `  })`,
    ]
  }

  return [
    `  const __pikkuDbUrl = process.env.${DATABASE_URL_VAR}`,
    `  if (!__pikkuDbUrl) {`,
    `    throw new Error(`,
    `      'This build connects to Postgres, so it needs ${DATABASE_URL_VAR} set to the database it should open.'`,
    `    )`,
    `  }`,
    `  const __pikkuPg = new PikkuKysely(logger, __pikkuDbUrl, undefined, undefined, __pikkuTracing)`,
    `  await __pikkuPg.init()`,
    ...(db.coercionImportPath
      ? [
          `  const kysely = __pikkuPg.kysely.withPlugin(`,
          `    createCoercionPlugin({ map: __pikkuCoercionMap })`,
          `  )`,
        ]
      : [`  const kysely = __pikkuPg.kysely`]),
  ]
}

/**
 * The paths of the extensions the database is opened with, bound once so the
 * app and a `db migrate` open it the same way.
 *
 * A compiled bun binary writes its embedded copies out beside the database first, since SQLite
 * cannot load a library from inside the binary's own filesystem — and, when it
 * carries a libsqlite3, points bun at that before anything opens a database,
 * because bun takes one only before its first open.
 */
const sqliteExtensionLines = (
  db: NonNullable<EntryGenerationContext['db']>
): string[] => {
  const extractTo = `__pikkuJoin(__pikkuDirname(__pikkuDbFile), '${EXTRACTED_EXTENSIONS_DIR}')`
  const library = hasSqliteLibrary(db)
    ? [
        `  const [__pikkuSqliteLibrary] = materializeEmbeddedFiles(`,
        `    [__pikkuEmbeddedSqliteLibrary],`,
        `    ${extractTo}`,
        `  )`,
        `  __pikkuBunDatabase.setCustomSQLite(__pikkuSqliteLibrary)`,
      ]
    : []
  if (!hasSqliteExtensions(db)) return library
  return [
    ...library,
    `  const __pikkuSqliteExtensions = materializeEmbeddedFiles(`,
    `    __pikkuEmbeddedSqliteExtensions,`,
    `    ${extractTo}`,
    `  )`,
  ]
}

/**
 * Where the migrations sit relative to the running artifact.
 *
 * A compiled bun binary has no directory — `import.meta.url` points inside the
 * embedded filesystem — so they resolve beside the executable, which is where
 * an operator unpacking an artifact puts them.
 */
const bundleDirExpression = `__pikkuDirname(process.execPath)`

/**
 * The command line, parsed before anything is opened.
 *
 * `version` and `help` have to answer without a database, a config factory or a
 * port, because the machine asking may be one where none of the three work yet
 * — which is exactly when someone runs them.
 */
const commandParseLines = (ctx: EntryGenerationContext): string[] => [
  `const __pikkuCommand = parseStandaloneCommand(process.argv.slice(2), {`,
  `  version: '${(ctx.version ?? 'unknown').replace(/'/g, "\\'")}',`,
  `  hasDb: ${Boolean(ctx.db)},`,
  ...(ctx.db ? [`  engine: '${ctx.db.engine}',`] : []),
  `})`,
  `if (__pikkuCommand.kind === 'exit') process.exit(__pikkuCommand.code)`,
]

/**
 * Runs a non-serve command against the database the app itself just opened, and
 * stops before a port is bound.
 *
 * Reusing the app's own connection is the point: a command that resolved its
 * own would be free to migrate a different database than the next `serve`
 * reads, and the two would only disagree once in production.
 */
const commandDispatchLines = (ctx: EntryGenerationContext): string[] => {
  if (!ctx.db) {
    return [`  if (__pikkuCommand.kind !== 'serve') process.exit(0)`, ``]
  }

  const dir = `__pikkuJoin(${bundleDirExpression}, 'db', '${ctx.db.engine}')`
  const handle =
    ctx.db.engine === 'sqlite'
      ? `databaseFile: __pikkuDbFile,${hasSqliteExtensions(ctx.db) ? ' extensions: __pikkuSqliteExtensions,' : ''}`
      : `sql: __pikkuPg.sql,`

  return [
    `  const __pikkuDbCommandTarget = {`,
    `    engine: '${ctx.db.engine}',`,
    `    migrationsDir: resolveMigrationsDir(${dir}),`,
    ...(ctx.db.declaredSchemaImportPath
      ? [`    declaredSchema: __pikkuDeclaredSchema,`]
      : []),
    `    ${handle}`,
    `  }`,
    `  if ((await runStandaloneCommand(__pikkuCommand, __pikkuDbCommandTarget)) === 'done') {`,
    ...(ctx.db.engine === 'postgres' ? [`    await __pikkuPg.close()`] : []),
    `    return`,
    `  }`,
    ``,
  ]
}

/** Imports the app's own lifecycle module, when it declares one. */
const lifecycleImportLines = (
  lifecycle: NonNullable<EntryGenerationContext['lifecycle']>
): string[] => [
  `import { ${lifecycle.variable} as __pikkuLifecycle } from '${lifecycle.importPath}'`,
]

/** The host modules' lifecycles and the app's, as the entry runs them. */
const composedLifecycleVariable = '__pikkuServerLifecycle'

/**
 * The lifecycle the entry calls its hooks on: the host modules' composed with
 * the app's when the build has platform services, else the app's own.
 */
const standaloneLifecycleVariable = (
  ctx: EntryGenerationContext
): string | undefined =>
  ctx.platformServices ? composedLifecycleVariable : entryLifecycleVariable(ctx)

/**
 * The host modules start before the app and stop after it, so the app's hooks
 * already see a started queue and its stop hooks still have one.
 */
const composedLifecycleLines = (ctx: EntryGenerationContext): string[] => {
  if (!ctx.platformServices) return []
  const app = entryLifecycleVariable(ctx)
  return [
    `const ${composedLifecycleVariable} = composeServerLifecycles([__pikkuHostLifecycle${app ? `, ${app}` : ''}])`,
  ]
}

/**
 * Runs the app's start hooks around the port opening, the same order and the
 * same services `pikku dev` gives them.
 *
 * `beforeStart` runs after `init` so a hook can rely on everything the server
 * resolved, and before `start` so work that must finish before the first
 * request — a seeded admin account, a schema probe — is finished when one
 * arrives.
 */
const lifecycleStartLines = (variable: string): string[] => [
  `  await ${variable}?.beforeStart?.(singletonServices)`,
]

const lifecycleAfterStartLines = (variable: string): string[] => [
  `  await ${variable}?.afterStart?.(singletonServices)`,
]

/**
 * Hands the stop hooks to the signal handler that owns the shutdown.
 *
 * The connection pool is closed in `afterStop`, once the app's own hook and the
 * server have both finished with it — a pool closed any earlier takes the
 * queries they are still allowed to make down with it. SQLite needs no
 * counterpart: the process exiting releases the file.
 */
const shutdownHooksArg = (ctx: EntryGenerationContext): string => {
  const before: string[] = []
  const after: string[] = []

  const lifecycle = standaloneLifecycleVariable(ctx)
  if (lifecycle) {
    before.push(`await ${lifecycle}?.beforeStop?.(singletonServices)`)
    after.push(`await ${lifecycle}?.afterStop?.(singletonServices)`)
  }
  if (ctx.db?.engine === 'postgres') {
    after.push(`await __pikkuPg.close()`)
  }
  // Last, so spans and logs the stop hooks themselves produce still leave.
  after.push(`await __pikkuTelemetry.close()`)

  if (before.length === 0 && after.length === 0) return ''

  const hooks: string[] = []
  if (before.length > 0) {
    hooks.push(`beforeStop: async () => { ${before.join('; ')} }`)
  }
  if (after.length > 0) {
    hooks.push(`afterStop: async () => { ${after.join('; ')} }`)
  }
  return `{ ${hooks.join(', ')} }`
}

/**
 * The local content service a project that configures `content` gets, the same
 * one `pikku dev` builds, so its `!!content` permissions can answer. An app that
 * sets `content` in its own config keeps it; otherwise the build supplies the
 * routes and the size limit, and the files live under `PIKKU_DATA_DIR`.
 * Resolve the key at startup, after platform services and only for the built-in
 * store. A host supplying content owns both its storage and its HTTP routes.
 */
const contentLines = (ctx: EntryGenerationContext): string[] => {
  const content = ctx.content!
  const platform = ctx.platformServices
    ? '(platformServices as any)'
    : undefined
  const secrets = platform
    ? `(${platform}.secrets ?? new LocalSecretService())`
    : 'new LocalSecretService()'
  return [
    `  const __pikkuContentOptions = (config as any).content`,
    `  const __pikkuContentConfig = ${platform ? `${platform}.content ? undefined : ` : ''}{`,
    `    uploadUrlPrefix: ${JSON.stringify(content.uploadUrlPrefix)},`,
    `    assetUrlPrefix: ${JSON.stringify(content.assetUrlPrefix)},`,
    ...(content.sizeLimit
      ? [`    sizeLimit: ${JSON.stringify(content.sizeLimit)},`]
      : []),
    `    ...__pikkuContentOptions,`,
    `    localFileUploadPath: __pikkuContentOptions?.localFileUploadPath ?? __pikkuContentOptions?.contentPath ?? __pikkuJoin(__pikkuRequireDataDir(), 'content'),`,
    `  }`,
    `  const __pikkuLocalContent = __pikkuContentConfig`,
    `    ? new LocalContent(__pikkuContentConfig, logger, (await ${secrets}.getSecret('PIKKU_CONTENT_SIGNING_KEY')).reveal())`,
    `    : undefined`,
  ]
}

/**
 * Fails with the variable's name rather than whatever SQLite says about a path
 * of `undefined/pikku.db`, which is the error an operator would otherwise have
 * to work backwards from.
 */
const dataDirHelperLines = (): string[] => [
  `function __pikkuRequireDataDir() {`,
  `  const dir = process.env.${DATA_DIR_VAR}`,
  `  if (!dir) {`,
  `    throw new Error(`,
  `      'This build needs somewhere to keep its files. Set ${DATA_DIR_VAR} to a writable directory that survives a release swap.'`,
  `    )`,
  `  }`,
  `  return dir`,
  `}`,
]

/**
 * `rustc -vV`, or nothing when no toolchain is installed. The triple then falls
 * back to the Node platform pair, which is right for every ordinary host — the
 * cases rustc knows better about (musl, Rosetta) are the ones where a Rust
 * toolchain is present anyway.
 */
const rustcHostOutput = async (): Promise<string | undefined> => {
  try {
    const { execFileSync } = await import('node:child_process')
    return execFileSync('rustc', ['-vV'], { encoding: 'utf-8', stdio: 'pipe' })
  } catch {
    return undefined
  }
}

export interface StandaloneProviderAdapterOptions {
  /**
   * Native projects to install the compiled server into as their sidecar —
   * every frontend whose `native.bundleServer` is set. The CLI fills
   * this in from the config.
   */
  nativeSidecars?: ReadonlyArray<{ name: string; dir: string }>
  port?: number
  /**
   * The host's platform services modules, in the order they run, from
   * `--platformServices`. The CLI resolves each to a file before it gets here.
   */
  platformServices?: readonly string[]
}

/**
 * What the entry has built by the time `createPlatformServices` runs, passed
 * to it as `runtime`.
 */
const runtimeServiceNames = (ctx: EntryGenerationContext): string[] => [
  'logger',
  ...(ctx.db ? ['kysely'] : []),
  'schedulerService',
  'queueService',
  'workflowService',
  'triggerService',
  'triggerSourceStore',
  'eventHub',
]

export class StandaloneProviderAdapter implements ProviderAdapter {
  readonly name = 'standalone'
  readonly deployDirName = 'standalone'
  readonly singleUnit = true
  readonly frontends = {
    kinds: ['spa', 'static', 'ssr'],
    embedded: true,
  } as const
  readonly supportedRuntimes = ['bun'] as const
  readonly bundlesSqliteLibrary = true
  readonly bundlesDeclaredSchema = true
  readonly shipsBundleChunks = true
  readonly buildsLocalContent = true
  private readonly port: number
  readonly nativeSidecars: ReadonlyArray<{ name: string; dir: string }>

  private readonly platformServices: readonly string[]

  constructor(options: StandaloneProviderAdapterOptions = {}) {
    this.port = options.port ?? 3000
    this.nativeSidecars = options.nativeSidecars ?? []
    this.platformServices = options.platformServices ?? []
  }

  /**
   * `bun build` fixes `process.env.NODE_ENV` as `development` unless told
   * otherwise, which sends error details to clients. Both the bundling pass
   * and the compile need the definition, since the first pass has already
   * replaced the expression by the time the compile runs.
   */
  getDefine(): Record<string, string> {
    return { 'process.env.NODE_ENV': '"production"' }
  }

  /** The modules the host named with `--platformServices`, if any. */
  platformServicesModule(): readonly string[] | undefined {
    return this.platformServices.length > 0 ? this.platformServices : undefined
  }

  private platformServicesImportLines(ctx: EntryGenerationContext): string[] {
    if (!ctx.platformServices) return []
    return [
      `import { createPlatformServices, serverLifecycle as __pikkuHostLifecycle } from '${ctx.platformServices.importPath}'`,
      `import { composeServerLifecycles } from '@pikku/core/internal/platform-services'`,
    ]
  }

  private platformServicesCallLines(ctx: EntryGenerationContext): string[] {
    if (!ctx.platformServices) return []
    return [
      `  const platformServices = await createPlatformServices(process.env as Record<string, string | undefined>, { ${runtimeServiceNames(ctx).join(', ')} })`,
    ]
  }

  private platformServicesSpreadLines(ctx: EntryGenerationContext): string[] {
    if (!ctx.platformServices) return []
    return [`    ...platformServices,`]
  }

  generateEntrySource(ctx: EntryGenerationContext): string {
    const lifecycle = standaloneLifecycleVariable(ctx)
    return [
      `// Generated standalone entry — all functions in one process`,
      `import { ConsoleLogger, InMemoryTriggerSourceStore } from '@pikku/core/services'`,
      `import { InMemoryQueueService } from '@pikku/core/services/in-memory-queue'`,
      `import { InMemoryTriggerService } from '@pikku/core/services/in-memory-trigger'`,
      `import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'`,
      `import { AsyncLocalStorage as __pikkuAsyncLocalStorage } from 'node:async_hooks'`,
      `import { asContextStorage as __pikkuAsContextStorage, createRuntimeTelemetry } from '@pikku/deploy-standalone/runtime'`,
      `import { assertAnalyticsSinksDeclared, createAnalyticsSinks } from '@pikku/core/analytics'`,
      ...(ctx.db
        ? [
            `import { KyselyTriggerSourceStore } from '@pikku/kysely'`,
            workflowServiceImport(ctx.db.engine).line,
            `import { InMemoryLeaseService } from '@pikku/core/services'`,
          ]
        : []),
      runtimeImport(ctx),
      `import { pikkuState } from '@pikku/core/state'`,
      `import { wireAgentScorerQueueWorkers } from '@pikku/core/agent-scorer'`,
      `import { InMemorySchedulerService } from '@pikku/schedule'`,
      `import { PikkuBunServer } from '@pikku/bun-server'`,
      `import { installEventHubDistributor } from '@pikku/core/internal/event-hub'`,
      ...(ctx.frontend
        ? [
            `import { frontendAssets${ctx.frontend.ssr ? ', frontendServer' : ''} } from '${STANDALONE_FRONTEND_MANIFEST}'`,
          ]
        : []),
      ...(ctx.embedded
        ? [
            `import { embeddedFiles as __pikkuEmbeddedFiles } from '${STANDALONE_EMBEDDED_MANIFEST}'`,
          ]
        : []),
      ...(ctx.db || ctx.content
        ? [
            `import { dirname as __pikkuDirname, join as __pikkuJoin } from 'node:path'`,
          ]
        : []),
      ...(ctx.content
        ? [
            `import { LocalSecretService } from '@pikku/core/services'`,
            `import { LocalContent } from '@pikku/core/services/local-content'`,
          ]
        : []),
      ...(ctx.db ? dbImportLines(ctx.db) : []),
      ...(ctx.lifecycle ? lifecycleImportLines(ctx.lifecycle) : []),
      ...this.platformServicesImportLines(ctx),
      ``,
      ctx.configImport,
      ctx.servicesImport,
      ctx.singletonServicesImport,
      ctx.mcpImport,
      `import '${ctx.bootstrapPath}'`,
      ``,
      ...composedLifecycleLines(ctx),
      `const baseLogger = new ConsoleLogger()`,
      `const port = parseInt(process.env.PORT || '${this.port}', 10)`,
      ...(ctx.embedded
        ? [
            `for (const { env, path } of __pikkuEmbeddedFiles) process.env[env] ??= path`,
          ]
        : []),
      ``,
      ...commandParseLines(ctx),
      ``,
      `async function main() {`,
      `  const config = await ${ctx.configVar}()`,
      `  const hostname = process.env.HOST || config.hostname || '0.0.0.0'`,
      `  // The factory receives the publisher and may return a cluster relay.`,
      `  const { services: eventHubServices, connectClusterRelay } = installEventHubDistributor()`,
      `  const { eventHub } = eventHubServices`,
      ...telemetryLines(ctx),
      `  const schedulerService = new InMemorySchedulerService()`,
      `  const queueService = new InMemoryQueueService()`,
      `  const triggerService = new InMemoryTriggerService()`,
      `  wireAgentScorerQueueWorkers()`,
      ...(ctx.db ? dbSetupLines(ctx.db) : []),
      // Before the services that look for their tables: `db update` creates them.
      ...commandDispatchLines(ctx),
      ...workflowServiceLines(ctx.db),
      ...triggerSourceStoreLines(ctx.db !== undefined),
      ...this.platformServicesCallLines(ctx),
      ...(ctx.content ? contentLines(ctx) : []),
      `  const __pikkuAnalyticsSinks = createAnalyticsSinks()`,
      `  const singletonServices = await ${ctx.servicesVar}(config, {`,
      `    logger,`,
      ...(ctx.db ? [`    kysely,`] : []),
      `    schedulerService,`,
      `    queueService,`,
      `    workflowService,`,
      `    workflowRunService,`,
      `    triggerService,`,
      `    triggerSourceStore,`,
      `    eventHub,`,
      ...(ctx.content
        ? [
            `    ...(__pikkuLocalContent ? { content: __pikkuLocalContent } : {}),`,
          ]
        : []),
      `    ...(__pikkuTelemetry.enabled ? { tracer: __pikkuTelemetry.tracer } : {}),`,
      `    ...(__pikkuTelemetry.otlpLive && { otlpLive: __pikkuTelemetry.otlpLive }),`,
      `    metrics: __pikkuTelemetry.metrics,`,
      `    analyticsSinks: __pikkuAnalyticsSinks,`,
      ...this.platformServicesSpreadLines(ctx),
      `  })`,
      `  // Use the same runtime services during invocation.`,
      `  Object.assign(singletonServices, { ...(__pikkuTelemetry.otlpLive && { otlpLive: __pikkuTelemetry.otlpLive }), tracer: singletonServices.tracer ?? __pikkuTelemetry.tracer })`,
      `  Object.assign(singletonServices, { metrics: __pikkuTelemetry.metrics, analyticsSinks: __pikkuAnalyticsSinks, ...eventHubServices })`,
      `  await connectClusterRelay(singletonServices.clusterRelay)`,
      `  assertAnalyticsSinksDeclared(__pikkuAnalyticsSinks)`,
      `  pikkuState(null, 'package', 'singletonServices', singletonServices)`,
      ``,
      ...(ctx.frontend
        ? [
            // A compiled binary has no directory to read: every file was
            // embedded, and the map is the only way back to it.
            `  const staticMounts = [{`,
            `    urlPrefix: '${ctx.frontend.urlPrefix}',`,
            `    directory: '',`,
            `    spaFallback: ${ctx.frontend.spaFallback},`,
            `    assets: frontendAssets,`,
            `  }]`,
            ``,
          ]
        : []),
      `  const server = new PikkuBunServer({ ...config, port, hostname${ctx.content ? ', content: __pikkuContentConfig' : ''}${ctx.frontend ? ', staticMounts' : ''}${ctx.frontend?.ssr ? ', frontendFetch: (request: Request) => frontendServer.fetch(request)' : ''} }, logger, { ${ctx.content ? 'localContent: __pikkuLocalContent, ' : ''}${ctx.mcpServerOption.replace(/,\s*$/, '')} })`,
      `  await server.init()`,
      `  await singletonServices.schedulerService?.start()`,
      `  await singletonServices.triggerService?.start()`,
      ...(lifecycle ? lifecycleStartLines(lifecycle) : []),
      `  server.enableExitOnSignals(${shutdownHooksArg(ctx)})`,
      `  await server.start()`,
      ...(lifecycle ? lifecycleAfterStartLines(lifecycle) : []),
      `  singletonServices.workflowService?.startRecovery?.(config.workflow?.recovery)`,
      ...sidecarHandshakeLines(),
      `}`,
      ``,
      `main().catch((err) => {`,
      `  baseLogger.error('Fatal: ' + err.message)`,
      `  process.exit(1)`,
      `})`,
      ``,
      ...(ctx.db?.engine === 'sqlite' || ctx.content
        ? [...dataDirHelperLines(), ``]
        : []),
    ].join('\n')
  }

  generateUnitConfigs(): Map<string, string> {
    return new Map()
  }

  generateInfraManifest(): string | null {
    return null
  }

  generateProviderConfigs(): Map<string, string> {
    return new Map()
  }

  getExternals(): string[] {
    return [
      ...nodeBuiltinExternals(),
      // Bun-native builtins are provided by the runtime and resolved by
      // `bun build --compile` — leave them as imports rather than inlining.
      'bun',
      'bun:*',
      'bun:sqlite',
      'bun:ffi',
      // Native code, which @pikku/inspector loads: esbuild has no loader for its
      // .node file, `bun build --compile` embeds it.
      '@ast-grep/napi',
      STANDALONE_FRONTEND_MANIFEST,
      STANDALONE_SQLITE_EXTENSIONS_MANIFEST,
      STANDALONE_EMBEDDED_MANIFEST,
    ]
  }

  /**
   * The bundle is not the artifact that runs — `bun build --compile` turns
   * it into the binary — so esbuild must not rename anything bun will rename
   * again. See `getMangleIdentifiers` on the adapter interface for the boot
   * failure the two passes produce together.
   */
  getMangleIdentifiers(): boolean {
    return false
  }

  getPlatform(): 'node' {
    return 'node'
  }

  async deploy(options: {
    buildDir: string
    logger: { info(msg: string): void; error(msg: string): void }
    onProgress?: (step: string, detail: string) => void
  }) {
    const { buildDir, logger } = options

    const { join, dirname } = await import('node:path')
    const { cp, readdir, writeFile, copyFile, mkdir, rm } =
      await import('node:fs/promises')
    const { existsSync } = await import('node:fs')

    // Find the unit dir with the bundle
    const entries = await readdir(buildDir)
    // An earlier run's `<unit>-dist` output sits beside the unit with its own bundle.js.
    const unitDirName = entries.find(
      (e) =>
        !e.startsWith('.') &&
        !(
          e.endsWith('-dist') && entries.includes(e.slice(0, -'-dist'.length))
        ) &&
        existsSync(join(buildDir, e, 'bundle.js'))
    )
    if (!unitDirName) {
      return {
        success: false,
        errors: [{ step: 'build', error: 'No bundle found' }],
      }
    }

    const unitDir = join(buildDir, unitDirName)
    const appName = unitDirName

    // --- 1. Output directory ---
    const outDir = join(buildDir, appName + '-dist')
    await mkdir(outDir, { recursive: true })

    // --- 2. Copy bundle ---
    await copyFile(join(unitDir, 'bundle.js'), join(outDir, 'bundle.js'))
    if (existsSync(join(unitDir, 'bundle.js.map'))) {
      await copyFile(
        join(unitDir, 'bundle.js.map'),
        join(outDir, 'bundle.js.map')
      )
    }
    const isChunk = (name: string) => name.startsWith('bundle.chunk-')
    for (const name of (await readdir(outDir)).filter(isChunk)) {
      await rm(join(outDir, name))
    }
    const chunks = (await readdir(unitDir)).filter(isChunk)
    for (const name of chunks) {
      await copyFile(join(unitDir, name), join(outDir, name))
    }
    logger.info(`Bundle: ${join(outDir, 'bundle.js')}`)

    // --- 2a. Frontend, when the build produced one ---
    // Copied here rather than only kept in the build directory: `bun build
    // --compile` follows the manifest import out of the copy it is given.
    const frontendDir = join(unitDir, STANDALONE_FRONTEND_DIR)
    if (existsSync(frontendDir)) {
      await cp(frontendDir, join(outDir, STANDALONE_FRONTEND_DIR), {
        recursive: true,
      })
      const manifestName = STANDALONE_FRONTEND_MANIFEST.replace('./', '')
      if (existsSync(join(unitDir, manifestName))) {
        await copyFile(join(unitDir, manifestName), join(outDir, manifestName))
      }
      logger.info(`Frontend: ${join(outDir, STANDALONE_FRONTEND_DIR)}`)
    }

    const embeddedDir = join(unitDir, STANDALONE_EMBEDDED_DIR)
    if (existsSync(embeddedDir)) {
      await cp(embeddedDir, join(outDir, STANDALONE_EMBEDDED_DIR), {
        recursive: true,
      })
      const manifestName = STANDALONE_EMBEDDED_MANIFEST.replace('./', '')
      await copyFile(join(unitDir, manifestName), join(outDir, manifestName))
      logger.info(`Embedded: ${join(outDir, STANDALONE_EMBEDDED_DIR)}`)
    }

    // --- 2a'. SQLite extensions, when the build staged any ---
    // `bun build --compile` follows the manifest to the libraries and embeds them.
    const extensionsDir = join(unitDir, STANDALONE_SQLITE_EXTENSIONS_DIR)
    if (existsSync(extensionsDir)) {
      await cp(extensionsDir, join(outDir, STANDALONE_SQLITE_EXTENSIONS_DIR), {
        recursive: true,
      })
      const manifestName = STANDALONE_SQLITE_EXTENSIONS_MANIFEST.replace(
        './',
        ''
      )
      if (existsSync(join(unitDir, manifestName))) {
        await copyFile(join(unitDir, manifestName), join(outDir, manifestName))
      }
      logger.info(
        `SQLite extensions: ${join(outDir, STANDALONE_SQLITE_EXTENSIONS_DIR)}`
      )
    }

    // --- 2a''. Migrations, when the app has a database ---
    // `db migrate` reads them from beside the binary, which is here — without this the shipped artifact
    // found no migrations and reported itself up to date.
    const migrationsDir = join(unitDir, 'db')
    if (existsSync(migrationsDir)) {
      await cp(migrationsDir, join(outDir, 'db'), { recursive: true })
      logger.info(`Migrations: ${join(outDir, 'db')}`)
    }

    // --- 2b. compile the bundle into a self-contained binary ---
    const { execFileSync } = await import('node:child_process')
    const binaryPath = join(outDir, appName)
    try {
      execFileSync(
        'bun',
        [
          ...bunCompileArgs(process.env.PIKKU_COMPILE_TARGET),
          '--minify',
          // Error class names are part of Pikku's HTTP responses.
          '--keep-names',
          // Without it the compile merges the chunks back into one module.
          ...(chunks.length > 0 ? ['--splitting'] : []),
          ...Object.entries(this.getDefine()).flatMap(([name, value]) => [
            '--define',
            `${name}=${value}`,
          ]),
          `--outfile=${binaryPath}`,
          join(outDir, 'bundle.js'),
        ],
        { stdio: 'pipe' }
      )
      logger.info(`Binary: ${binaryPath}`)
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      return {
        success: false,
        errors: [
          {
            step: 'compile',
            error: `Bun compilation failed: ${message}`,
          },
        ],
      }
    }

    // --- 2c. native apps that ship this server as their sidecar ---
    let targetTriple: string | undefined
    if (this.nativeSidecars.length > 0) {
      const { hostTargetTriple } = await import('./tauri/target-triple.js')
      const { installSidecar } = await import('./tauri/project.js')
      try {
        targetTriple = hostTargetTriple({
          rustcVersionVerbose: await rustcHostOutput(),
        })
        for (const app of this.nativeSidecars) {
          const sidecar = await installSidecar({
            dir: app.dir,
            binaryPath: join(outDir, appName),
            targetTriple,
          })
          logger.info(`Native app ${app.name}: sidecar ${sidecar.path}`)
        }
      } catch (e: unknown) {
        return {
          success: false,
          errors: [
            {
              step: 'native',
              error: e instanceof Error ? e.message : String(e),
            },
          ],
        }
      }
    }

    // --- 3. config/ — empty template with .env example ---
    const configDir = join(outDir, 'config')
    await mkdir(configDir, { recursive: true })
    await writeFile(
      join(configDir, '.env.example'),
      [`PORT=${this.port}`, 'HOST=0.0.0.0', 'NODE_ENV=production', ''].join(
        '\n'
      ),
      'utf-8'
    )

    // --- 4. Zip ---
    try {
      const zipPath = outDir + '.zip'
      const { execSync } = await import('node:child_process')
      execSync(
        `cd "${dirname(outDir)}" && zip -r "${zipPath}" "${appName}-dist/"`,
        {
          stdio: 'pipe',
        }
      )
      logger.info(`Zip: ${zipPath}`)
    } catch {
      logger.info('zip not available — directory ready as-is')
    }

    logger.info(`Output: ${outDir}`)

    return {
      success: true,
      workersDeployed: [appName],
      resourcesCreated: [],
      errors: [],
      targetTriple,
    }
  }
}
