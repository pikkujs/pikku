import {
  migrationRecords,
  SCHEMA_PLACEHOLDER,
  writeSchema,
  qualifiedTableKey,
  type DeclaredSchema,
} from '@pikku/kysely/update'
import {
  APP_TABLES_SOURCE,
  type ColumnInfo,
  type DesiredSchema,
  type GenerateResult,
  type LiveDatabase,
  type LoadedDeclaration,
  type Materialize,
  type PlanTarget,
  PostgresIntrospector,
  type PostgresQueryClient,
  type SchemaMap,
  type SchemaSource,
  SqliteIntrospector,
  TABLES_FILE,
  coveredTable,
  diffSchemas,
  introspectorToMap,
  liveTarget,
  planDeclaredTables,
  planMigrations,
  postgresSchemaMap,
  quoteIdentifier,
  snakeCase,
  sqliteSchemaMap,
  updateLiveDatabase,
} from '@pikku/kysely/update'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  resolve,
  isAbsolute,
  relative,
  dirname,
  join,
  extname,
  sep,
} from 'node:path'
import type { ContentService } from '@pikku/core/services'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { CamelCasePlugin, Kysely, PostgresDialect, sql } from 'kysely'
import type { PGlite } from '@electric-sql/pglite'
import { refuseUnsupportedDatabase } from './unsupported-database.js'
import { runDeclaredSql } from './declaration-probe.js'
import { traceDialect, type TraceDriverOptions } from '@pikku/kysely'
import {
  migrate,
  baselineMigrations,
  checkProbeHook,
  postgresProbeExecutor,
  type MigrateResult,
} from '@pikku/migrator-sql'
import {
  applyPikkuSchemas,
  compilePikkuSchemas,
  pikkuSchemas,
  requiredPikkuSchemas,
  resolveRequirements,
  tableRequirements,
  withUserTable,
  createCoercionPlugin,
  type PikkuSchema,
  type RequiredTypes,
  type CoercionMap,
} from '@pikku/kysely'
import { loadAuthOptions, getAuthMigrations } from './better-auth-schema.js'
import { generateSchemaTypes, type CodegenResult } from './db-codegen.js'
import { generateZodTypes, type ZodCodegenResult } from './zod-codegen.js'
import {
  loadMergedDeclaration,
  type AddonDeclaration,
} from './addon-declarations.js'
import { SqliteMigrationExecutor } from '@pikku/migrator-sql/sqlite'
import { createSqliteKysely } from './sqlite/sqlite-kysely.js'
import {
  loadSqliteRuntime,
  type SyncSqliteDatabase,
} from '@pikku/migrator-sql/sqlite'
import {
  DEFAULT_SQLITE_EXTENSIONS,
  explainMissingSqliteExtension,
  openSqlite,
  type SqliteExtensionContext,
} from './sqlite/sqlite-extensions.js'
import { wipeSqlite } from './sqlite/sqlite-wipe.js'
import { devSeed as runDevSeed, type DevSeedResult } from './sqlite/dev-seed.js'
import {
  insideFolder,
  isSeedFile,
  isSeedRef,
  planSeed,
  readSeedFolder,
} from './seed-records.js'
import { PostgresMigrationExecutor } from '@pikku/migrator-sql/postgres'
import { createPGliteKysely } from './postgres/pglite-kysely.js'
import {
  createScratchPool,
  scratchServerUrl,
  withScratchServerDatabase,
} from './postgres/scratch-server.js'
import { openPristineDatabase } from './postgres/pristine-snapshot.js'
import { sqliteConstraintNotice } from './sqlite-constraint-notice.js'
import type { UserConfigShape } from '../commands/db-shared.js'

// ─── Resolved DB descriptors ─────────────────────────────────────────────────

interface ResolvedDbBase {
  rootDir: string
  /** The generated tree: where the `#pikku/db` forwarder `db/tables.ts` imports is written. */
  outDir: string
  migrationsDir: string
  schemaFile: string
  coercionFile: string
  manifestFile: string
  schemaJsonFile: string
  /** The annotations sidecar, compiled from the column annotations in db/tables.ts. */
  classificationsGenJsonFile: string
  /** Where the project declares its own tables, whether or not it does. */
  tablesFile: string
  enumsFile: string
  zodFile: string
  camelCase: boolean
  /**
   * Schema whose qualifier the generated types drop, from `db.defaultSchema`.
   * Unlike `schema` this applies to both dialects — sqlite has no schemas to
   * qualify with, so it is simply inert there.
   */
  defaultSchema?: string
}

export interface ResolvedSqliteDb
  extends ResolvedDbBase, SqliteExtensionContext {
  dialect: 'sqlite'
  dbFile: string
  runtimeDir: string
  devSeedFile: string
}

export interface ResolvedPostgresDb extends ResolvedDbBase {
  dialect: 'postgres'
  mode: 'url' | 'pglite'
  connectionString?: string
  pgliteDir?: string
  runtimeDir: string
  devSeedFile: string
  /**
   * Postgres extensions the embedded PGlite databases must load, as declared by
   * `db.pgliteExtensions` in the project's pikku.config.json. See
   * {@link loadPGliteExtensions}.
   *
   * Carried even in `url` mode: the shadow database the CLI migrates and
   * introspects is PGlite whichever server the project itself runs against, so
   * a migration that needs an extension needs it here too.
   */
  pgliteExtensions: string[]
  /**
   * The schema generated migrations create their tables in, from `db.schema`.
   *
   * Postgres only — hence its absence from `ResolvedSqliteDb` rather than a
   * runtime check. sqlite's `REFERENCES` clause takes a bare table name, so
   * qualified DDL does not compile there at all.
   */
  schema?: string
}

export type ResolvedDb = ResolvedSqliteDb | ResolvedPostgresDb

// ─── Resolution ───────────────────────────────────────────────────────────────

/**
 * Parse a DATABASE_URL string into the subset of UserConfigShape that resolveDb understands.
 * - postgres(ql):// → { postgresUrl }
 * - libsql:// or http(s):// → {} (remote, not handled by the CLI layer)
 * - any other `scheme://` is refused, so it is never opened as a file of that name
 * - anything else → { sqliteDb } (local file path)
 */
export function parseDatabaseUrl(
  url: string
): Pick<UserConfigShape, 'sqliteDb' | 'postgresUrl'> {
  if (/^postgres(ql)?:\/\//.test(url)) return { postgresUrl: url }
  if (/^(libsql|https?):\/\//.test(url)) return {}
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url)?.[1]
  if (scheme && !/^(file|sqlite)$/i.test(scheme)) {
    throw new Error(
      `DATABASE_URL has the unsupported scheme '${scheme}://'. Use a postgres:// URL or a path to a SQLite file.`
    )
  }
  return { sqliteDb: url }
}

const LOOPBACK_HOST = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i

/**
 * Refuse a database that is not on this machine. Anything that cannot be read
 * as a single loopback host is refused too: `host=` in the query overrides the
 * URL's host in libpq, and a comma list is several hosts. The message names the
 * host alone, because the URL carries the password.
 */
export function assertLocalDatabase(resolved: ResolvedDb): void {
  const connectionString =
    'connectionString' in resolved ? resolved.connectionString : undefined
  if (!connectionString) return
  let url: URL | undefined
  try {
    url = new URL(connectionString)
  } catch {
    url = undefined
  }
  const local =
    url &&
    LOOPBACK_HOST.test(url.hostname) &&
    !url.searchParams.has('host') &&
    !url.searchParams.has('hostaddr')
  if (!local) {
    throw new Error(
      `Refusing to migrate a database that is not local (host: ${url?.hostname || 'unreadable'}).`
    )
  }
}

/**
 * Resolve a UserConfigShape into an absolute-path descriptor.
 * Returns null when neither sqliteDb nor postgresUrl is configured.
 */
export function resolveDb(
  userConfig: UserConfigShape,
  rootDir: string,
  outDir: string,
  runtimeDir?: string,
  dbConfig?:
    | {
        schema?: string
        defaultSchema?: string
        pgliteExtensions?: string[]
        sqliteExtensions?: string[]
      }
    | string
): ResolvedDb | null {
  // The parameter took a bare schema string before `defaultSchema` existed;
  // both forms are accepted so callers outside this repo keep working.
  const schema = typeof dbConfig === 'string' ? dbConfig : dbConfig?.schema
  const defaultSchema =
    typeof dbConfig === 'string' ? undefined : dbConfig?.defaultSchema
  const resolvedRuntimeDir = runtimeDir
    ? resolveAgainst(rootDir, runtimeDir)
    : join(rootDir, '.pikku-runtime')
  const base = (sub: string): ResolvedDbBase => ({
    rootDir,
    outDir,
    migrationsDir: resolveAgainst(rootDir, sub),
    schemaFile: join(outDir, 'db', 'schema.gen.ts'),
    coercionFile: join(outDir, 'db', 'coercion.gen.ts'),
    manifestFile: join(outDir, 'db', 'classification.gen.ts'),
    schemaJsonFile: join(outDir, 'db', 'pikku-db-schema.gen.json'),
    enumsFile: join(outDir, 'db', 'enums.gen.ts'),
    // The sidecar lives in db/, where both readers look for it: the codegen's
    // loadAnnotations() and Studio (db/annotations.gen.json).
    classificationsGenJsonFile: join(rootDir, 'db', 'annotations.gen.json'),
    tablesFile: join(rootDir, TABLES_FILE),
    zodFile: join(outDir, 'db', 'zod.gen.ts'),
    camelCase: true,
    defaultSchema,
  })

  refuseUnsupportedDatabase(userConfig)
  if (userConfig.postgresUrl && userConfig.sqliteDb) {
    throw new Error(
      'Both postgresUrl and sqliteDb are set. Configure exactly one database dialect.'
    )
  }

  const pgliteExtensions =
    (typeof dbConfig === 'string' ? undefined : dbConfig?.pgliteExtensions) ??
    []

  if (userConfig.postgresUrl) {
    return {
      dialect: 'postgres',
      mode: 'url',
      connectionString: userConfig.postgresUrl,
      runtimeDir: resolvedRuntimeDir,
      devSeedFile: resolveAgainst(rootDir, 'db/postgres-dev-seed.sql'),
      pgliteExtensions,
      schema,
      ...base('db/postgres'),
    }
  }

  const sqliteDb =
    userConfig.sqliteDb ??
    (existsSync(join(rootDir, 'db/sqlite'))
      ? join(resolvedRuntimeDir, 'dev.db')
      : undefined)

  if (sqliteDb) {
    if (schema) {
      throw new Error(
        `db.schema is set to '${schema}', but the resolved database is sqlite. ` +
          'sqlite has one schema to be in, and its REFERENCES clause takes a bare ' +
          'table name, so qualified DDL does not compile there. Remove db.schema, ' +
          'or configure postgres.'
      )
    }
    return {
      dialect: 'sqlite',
      dbFile: resolveAgainst(rootDir, sqliteDb),
      runtimeDir: resolvedRuntimeDir,
      devSeedFile: resolveAgainst(rootDir, 'db/sqlite-dev-seed.sql'),
      ...sqliteExtensionContext(rootDir, dbConfig),
      ...base('db/sqlite'),
    }
  }

  if (existsSync(join(rootDir, 'db/postgres'))) {
    return {
      dialect: 'postgres',
      mode: 'pglite',
      pgliteDir: join(resolvedRuntimeDir, 'dev-postgres'),
      runtimeDir: resolvedRuntimeDir,
      devSeedFile: resolveAgainst(rootDir, 'db/postgres-dev-seed.sql'),
      pgliteExtensions,
      schema,
      ...base('db/postgres'),
    }
  }

  return null
}

function sqliteExtensionContext(
  rootDir: string,
  dbConfig: Parameters<typeof resolveDb>[4]
): SqliteExtensionContext {
  const declared =
    typeof dbConfig === 'string' ? undefined : dbConfig?.sqliteExtensions
  return {
    rootDir,
    sqliteExtensions: declared ?? DEFAULT_SQLITE_EXTENSIONS,
    sqliteExtensionsDeclared: declared !== undefined,
  }
}

function resolveAgainst(root: string, p: string): string {
  return isAbsolute(p) ? p : resolve(root, p)
}

export interface OwnedPostgresClient extends PostgresQueryClient {
  connect?(): Promise<unknown>
  end(): Promise<void>
  __connectionString?: string
  __pglite?: PGlite
}

async function createPostgresClient(
  resolved: ResolvedPostgresDb
): Promise<OwnedPostgresClient> {
  if (resolved.mode === 'url') {
    const { Client } = await import('pg')
    const client = new Client({ connectionString: resolved.connectionString })
    await client.connect()
    return Object.assign(client, {
      __connectionString: resolved.connectionString,
    })
  }

  if (!resolved.pgliteDir) {
    throw new Error('PGlite Postgres resolution is missing pgliteDir.')
  }

  mkdirSync(dirname(resolved.pgliteDir), { recursive: true })
  const db = await createEmbeddedPostgres(resolved, resolved.pgliteDir)
  return pgliteAsClient(db)
}

/**
 * What an embedded PGlite instance needs beyond its data directory: where to
 * resolve extension packages from, and which ones to load.
 *
 * A `ResolvedPostgresDb` already is one, which is what lets every call site
 * that has one pass it straight through.
 */
export interface PGliteExtensionContext {
  rootDir: string
  pgliteExtensions: string[]
}

interface EmbeddedPostgresWasm {
  pgliteWasmModule: WebAssembly.Module
  initdbWasmModule: WebAssembly.Module
}

let embeddedPostgresWasm: Promise<EmbeddedPostgresWasm | undefined> | undefined

/**
 * Compile PGlite's two WASM modules once and hand them to every instance.
 *
 * PGlite already caches them across instances internally, so this saves one
 * 10.5MB compile per process rather than one per instance — measured at ~5% off
 * a four-instance run. It is worth the few lines because a `WebAssembly.Module`
 * is stateless compiled code, safe to instantiate any number of times.
 *
 * Note what this does *not* fix: each instance still compiles ~4MB of its own
 * WASM (~3.3MB of it the pgcrypto side module, which PGlite offers no way to
 * share) across ~15 module constructions, and frees it on close. That per
 * instance churn is the suspected trigger for the rare V8 abort seen in CI on
 * Linux x64, where PKU-based ThreadIsolation loses track of a code allocation:
 *
 *   Check failed: jit_page_->allocations_.erase(addr) == 1.
 *
 * Resolution mirrors PGlite's own `new URL('./pglite.wasm', import.meta.url)`.
 * If the files are not where the package puts them (a bundled CLI, say), we
 * hand back nothing and PGlite loads them itself as before.
 */
async function loadEmbeddedPostgresWasm(): Promise<
  EmbeddedPostgresWasm | undefined
> {
  try {
    const dist = dirname(
      createRequire(import.meta.url).resolve('@electric-sql/pglite')
    )
    const [pgliteWasmModule, initdbWasmModule] = await Promise.all([
      WebAssembly.compile(readFileSync(join(dist, 'pglite.wasm'))),
      WebAssembly.compile(readFileSync(join(dist, 'initdb.wasm'))),
    ])
    return { pgliteWasmModule, initdbWasmModule }
  } catch {
    return undefined
  }
}

/**
 * A PGlite extension, as the packages that publish one export it: an object
 * carrying the `setup` that hands PGlite the WASM bundle, or a URL/string
 * pointing at a remote one.
 *
 * Structural rather than imported from PGlite so a project's extension package
 * — built against its own copy of `@electric-sql/pglite` — is recognised
 * whatever the two versions are.
 */
type PGliteExtension = { name?: string; setup: (...args: any[]) => unknown }

const isPGliteExtension = (value: unknown): value is PGliteExtension =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as PGliteExtension).setup === 'function'

/**
 * Turn a declared extension specifier into the module that publishes it.
 *
 * A bare name is one of PGlite's own contrib extensions (`hstore`, `citext`,
 * `uuid_ossp`), which ship with the CLI's copy of PGlite and need nothing
 * installed. Anything else is a package the project depends on — pgvector, say,
 * as `@electric-sql/pglite-pgvector` — so it is resolved from the project first
 * and only then from the CLI, since the project is where a user installs it.
 */
async function importPGliteExtensionModule(
  spec: string,
  rootDir: string
): Promise<Record<string, unknown>> {
  const id =
    spec.includes('/') || spec.startsWith('@')
      ? spec
      : `@electric-sql/pglite/contrib/${spec}`

  for (const from of [join(rootDir, 'package.json'), import.meta.url]) {
    let resolvedPath: string
    try {
      resolvedPath = createRequire(from).resolve(id)
    } catch {
      continue
    }
    return (await import(pathToFileURL(resolvedPath).href)) as Record<
      string,
      unknown
    >
  }

  throw new Error(
    `The PGlite extension '${spec}' could not be resolved as '${id}', ` +
      `from either the project (${rootDir}) or the pikku CLI. ` +
      `Install it in your project, or name one of PGlite's bundled contrib ` +
      `extensions (hstore, citext, uuid_ossp, …), which need no install.`
  )
}

/**
 * Load every extension the project declares, keyed the way PGlite wants them.
 *
 * The key is the export name (`vector`, `hstore`), which is also the name the
 * SQL uses, so `CREATE EXTENSION vector` finds what a declaration of
 * `@electric-sql/pglite-pgvector` loaded. A module exporting several is fine —
 * all of them are taken — and a `default` export is used only when it is the
 * only extension there, so a package that default-exports the same object it
 * also names is not registered twice.
 */
export async function loadPGliteExtensions(
  rootDir: string,
  specs: string[]
): Promise<Record<string, PGliteExtension>> {
  const extensions: Record<string, PGliteExtension> = {}

  for (const spec of specs) {
    const module = await importPGliteExtensionModule(spec, rootDir)
    const found = Object.entries(module).filter(([, value]) =>
      isPGliteExtension(value)
    ) as [string, PGliteExtension][]
    const named = found.filter(([name]) => name !== 'default')
    const chosen = named.length > 0 ? named : found

    if (chosen.length === 0) {
      throw new Error(
        `'${spec}' exports no PGlite extension. A PGlite extension is an ` +
          `object with a 'setup' function — check that the package is one, ` +
          `and that its version matches the PGlite the CLI runs.`
      )
    }

    for (const [name, extension] of chosen) {
      extensions[name === 'default' ? (extension.name ?? spec) : name] =
        extension
    }
  }

  return extensions
}

async function createEmbeddedPostgres(
  context: PGliteExtensionContext,
  dataDir?: string,
  loadDataDir?: Blob
): Promise<PGlite> {
  embeddedPostgresWasm ??= loadEmbeddedPostgresWasm()

  // pgvector is loaded whether or not the project declares it: retrieval over
  // embeddings is common enough that `CREATE EXTENSION vector` should just work,
  // and loading it costs nothing measurable until a migration creates it. The
  // CLI pins it to the exact PGlite it was built for (see package.json); a
  // project that declares its own copy in `pgliteExtensions` overrides this one.
  const [{ PGlite }, { pgcrypto }, { vector }, wasm, declared] =
    await Promise.all([
      import('@electric-sql/pglite'),
      import('@electric-sql/pglite/contrib/pgcrypto'),
      import('@electric-sql/pglite-pgvector'),
      embeddedPostgresWasm,
      loadPGliteExtensions(context.rootDir, context.pgliteExtensions),
    ])

  // PGlite runs Postgres as an Emscripten module, and Emscripten's exit handler
  // writes the WASM program's status straight to `process.exitCode` — booting a
  // database leaves it at 99 even though nothing failed. The CLI's bin then
  // ends with `process.exit(process.exitCode ?? 0)`, so any command that merely
  // touched the embedded database reported failure after doing all of its work
  // correctly. Restore whatever the process had before the boot.
  const exitCodeBeforeBoot = process.exitCode
  const db = new PGlite({
    ...(dataDir ? { dataDir } : {}),
    ...(loadDataDir ? { loadDataDir } : {}),
    ...wasm,
    extensions: {
      pgcrypto,
      vector,
      ...declared,
    },
  })
  await db.waitReady
  if (process.exitCode !== exitCodeBeforeBoot) {
    // `?? 0` because assigning `undefined` does not clear an already-set
    // exitCode under bun, which is the runtime the boot pollutes it on.
    process.exitCode = exitCodeBeforeBoot ?? 0
  }
  return db
}

/**
 * PGlite reports an extension it was never given as a plain
 * `extension "x" is not available`, which reads as though the SQL is at fault.
 * It is not: the database is real Postgres, the migration is fine, and the one
 * thing missing is the declaration that would have loaded the extension into
 * this particular instance. Say so, since nothing else in the message points
 * anywhere near the fix.
 */
function explainMissingExtension(error: unknown, declared: string[]): unknown {
  const message = error instanceof Error ? error.message : ''
  const match = /extension "([^"]+)" is not available/.exec(message)
  if (!match) return error

  const name = match[1]
  return new Error(
    `The embedded PGlite database has no '${name}' extension. ` +
      `The CLI migrates a PGlite shadow database to type and diff your schema, ` +
      `so every extension your migrations use, other than pgcrypto and vector ` +
      `(pgvector), which are always loaded, has to be declared as ` +
      `db.pgliteExtensions in pikku.config.json — e.g. "db": { "pgliteExtensions": ["${name}"] } ` +
      `for a PGlite contrib extension, or the package that publishes it.` +
      (declared.length > 0
        ? ` Currently declared: ${declared.join(', ')}.`
        : ''),
    { cause: error }
  )
}

function pgliteAsClient(db: PGlite): OwnedPostgresClient {
  return {
    query: (sql: string, params?: unknown[]) => db.query(sql, params),
    exec: (sql: string) => db.exec(sql),
    __pglite: db,
    end: async () => {
      if (!db.closed) {
        await db.close()
      }
    },
  }
}

export async function withPostgresClient<T>(
  resolved: ResolvedPostgresDb,
  run: (client: OwnedPostgresClient) => Promise<T>
): Promise<T> {
  const client = await createPostgresClient(resolved)
  try {
    return await run(client)
  } catch (error) {
    // Only the embedded database's missing extensions are the declaration's
    // doing. On a real server it is the server that lacks the extension, and
    // pointing at the CLI's config would send the reader the wrong way.
    throw resolved.mode === 'pglite'
      ? explainMissingExtension(error, resolved.pgliteExtensions)
      : error
  } finally {
    await client.end()
  }
}

async function loadCoercionPlugin(
  coercionFile: string
): Promise<CoercionMap | undefined> {
  try {
    const mod = await import(coercionFile)
    return mod.coercionMap as CoercionMap
  } catch {
    return undefined
  }
}

// ─── Migrate + codegen ────────────────────────────────────────────────────────

export interface MigrateAndCodegenOutcome {
  migrate: MigrateResult
  codegen: CodegenResult
  zod: ZodCodegenResult
  classificationsJsonWritten: boolean
}

/**
 * A replay of the migrations onto a throwaway database, to read what they
 * define. Nothing there to lose, so a destructive one is no reason to stop.
 */
const REPLAY = { allowDestructive: true }

export interface MigrateAndCodegenOptions {
  /**
   * The addons the project wires, whose declared tables join its own. Left out
   * by a caller with no inspector state (`pikku all` generating a first set of
   * types), the annotations written are the app's alone until the next
   * `db migrate`.
   */
  addons?: AddonDeclaration[]
  /** Apply migrations marked `-- pikku:destructive` to the configured database. */
  allowDestructive?: boolean
  /**
   * Apply the migrations to a throwaway database and introspect that, instead
   * of touching the configured one.
   *
   * The generated types describe the schema the migrations define, which is the
   * contract — a live database additionally carries whatever has drifted into
   * it (tables a runtime bootstrapped, leftovers from a reverted branch), and
   * introspecting one makes codegen depend on a reachable, already-migrated
   * server. That ordering is the problem this solves: codegen can now run
   * before deploy-time migrations, on a machine with no database at all.
   *
   * SQLite uses `:memory:`; Postgres uses an embedded PGlite (real Postgres,
   * and it needs no `CREATEDB` privilege anywhere).
   */
  scratch?: boolean
}

export async function migrateAndCodegen(
  resolved: ResolvedDb,
  options: MigrateAndCodegenOptions = {}
): Promise<MigrateAndCodegenOutcome> {
  let migrateResult!: MigrateResult
  let codegenResult!: CodegenResult
  // A scratch database holds nothing to lose; the configured one does.
  const applying = {
    allowDestructive: options.scratch || options.allowDestructive,
  }

  const declaration = await loadMergedDeclaration(
    resolved.rootDir,
    resolved.outDir,
    options.addons,
    { dialect: resolved.dialect }
  )

  // Codegen reads the sidecar, so it is written first.
  const classificationsJsonWritten = writeAnnotationsSidecar(
    resolved.classificationsGenJsonFile,
    declaration
  )

  if (resolved.dialect === 'sqlite') {
    if (!options.scratch) {
      mkdirSync(dirname(resolved.dbFile), { recursive: true })
    }
    const db = await openSqlite(
      resolved,
      options.scratch ? ':memory:' : resolved.dbFile
    )
    try {
      const executor = new SqliteMigrationExecutor(db)
      try {
        migrateResult = await migrate(
          executor,
          resolved.migrationsDir,
          applying
        )
      } catch (error) {
        throw explainMissingSqliteExtension(error, resolved)
      }
      const introspector = new SqliteIntrospector(db)
      codegenResult = await generateSchemaTypes(introspector, {
        outFile: resolved.schemaFile,
        coercionFile: resolved.coercionFile,
        manifestFile: resolved.manifestFile,
        schemaJsonFile: resolved.schemaJsonFile,
        enumsFile: resolved.enumsFile,
        camelCase: resolved.camelCase,
        defaultSchema: resolved.defaultSchema,
        rootDir: resolved.rootDir,
        dialect: 'sqlite',
        migrationsDir: resolved.migrationsDir,
      })
    } finally {
      db.close()
    }
  } else {
    const withClient = options.scratch
      ? <T>(
          r: ResolvedPostgresDb,
          run: (c: OwnedPostgresClient) => Promise<T>
        ) => withScratchPostgresDatabase(r, run)
      : withPostgresClient
    await withClient(resolved, async (client) => {
      const introspector = new PostgresIntrospector(client)
      try {
        const executor = new PostgresMigrationExecutor(client)
        migrateResult = await migrate(executor, resolved.migrationsDir, {
          ...applying,
          beforeMigration: options.scratch
            ? undefined
            : checkProbeHook('postgres', postgresProbeExecutor(client)),
        })
        codegenResult = await generateSchemaTypes(introspector, {
          outFile: resolved.schemaFile,
          coercionFile: resolved.coercionFile,
          manifestFile: resolved.manifestFile,
          schemaJsonFile: resolved.schemaJsonFile,
          enumsFile: resolved.enumsFile,
          camelCase: resolved.camelCase,
          defaultSchema: resolved.defaultSchema,
          rootDir: resolved.rootDir,
          dialect: 'postgres',
          migrationsDir: resolved.migrationsDir,
        })
      } finally {
        await introspector.close()
      }
    })
  }

  const zodResult = generateZodTypes({
    schemaFile: resolved.schemaFile,
    outFile: resolved.zodFile,
    formats: codegenResult.zodFormats,
    constraints: codegenResult.zodConstraints,
    serverSet: codegenResult.zodServerSet,
  })

  return {
    migrate: migrateResult,
    codegen: codegenResult,
    zod: zodResult,
    classificationsJsonWritten,
  }
}

// ─── SQLite-only operations ───────────────────────────────────────────────────

/**
 * Apply the dev seed file. Only {@link reset} calls this, immediately after
 * migrating a database it has just wiped, which is what lets a seed file be
 * plain `INSERT`s rather than idempotent ones.
 *
 * `reset` refuses production before it gets here, so this guard is unreachable
 * through the CLI. It stays because the export is reachable without it.
 */
export async function devSeed(resolved: ResolvedDb): Promise<DevSeedResult> {
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `pikku dev seed refused: NODE_ENV=production. Seed data is test data — it only runs in dev.`
    )
  }

  if (resolved.dialect === 'sqlite') {
    const db = await openSqlite(resolved, resolved.dbFile)
    try {
      return runDevSeed(db, resolved.devSeedFile)
    } catch (error) {
      throw explainMissingSqliteExtension(error, resolved)
    } finally {
      db.close()
    }
  }

  if (!existsSync(resolved.devSeedFile)) {
    return { applied: false, bytes: 0 }
  }

  const sql = readFileSync(resolved.devSeedFile, 'utf8')
  if (sql.trim().length === 0) {
    return { applied: false, bytes: 0 }
  }

  const run = async (client: {
    exec?: (sql: string) => Promise<unknown>
    query: (sql: string) => Promise<unknown>
  }) => {
    if (typeof client.exec === 'function') {
      await client.exec(sql)
    } else {
      await client.query(sql)
    }
  }
  await withPostgresClient(resolved, run)

  return { applied: true, bytes: Buffer.byteLength(sql) }
}

/**
 * The first table that holds a row, or undefined when the database is empty.
 * The migration tracking table does not count: it has rows from the first
 * migration on.
 */
export async function firstTableWithRows(
  resolved: ResolvedDb
): Promise<string | undefined> {
  const tables = [...(await introspectSchema(resolved)).keys()].filter(
    (t) => t.split('.').pop() !== 'sql_migrations'
  )
  const quote = (t: string) =>
    t
      .split('.')
      .map((part) => `"${part}"`)
      .join('.')
  if (resolved.dialect === 'sqlite') {
    const db = await openSqlite(resolved, resolved.dbFile)
    try {
      return tables.find(
        (t) => db.prepare(`SELECT 1 FROM ${quote(t)} LIMIT 1`).get() != null
      )
    } finally {
      db.close()
    }
  }
  const find = async (client: {
    query: (sql: string) => Promise<{ rows: unknown[] }>
  }) => {
    for (const t of tables) {
      const { rows } = await client.query(`SELECT 1 FROM ${quote(t)} LIMIT 1`)
      if (rows.length) return t
    }
    return undefined
  }
  return withPostgresClient(resolved, find)
}

export interface SeedFromResult {
  created: Record<string, number>
  skipped: Record<string, number>
}

/**
 * Checks `dir` (one `<table>.json` of records per table) against the database's
 * schema and, when it holds, writes the records in dependency order, in one
 * transaction. A record whose `slug` already exists is skipped, never updated.
 * A field set to `{ ref, slug }` takes the id of that record in the table it
 * names.
 */
export async function seedFromFolder(
  resolved: ResolvedDb,
  dir: string,
  options: {
    /** The tables a seed may write: a file for any other table is refused. */
    tables: string[]
    content?: Pick<ContentService, 'copyFile'> &
      Partial<Pick<ContentService, 'deleteFile'>>
  }
): Promise<SeedFromResult> {
  const { content } = options
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `pikku db seed refused: NODE_ENV=production. Seed data only runs in dev.`
    )
  }
  const schema = await introspectSchema(resolved)
  const files = readSeedFolder(dir)
  const plan = planSeed(schema, files, dir, options.tables)
  if (
    !content &&
    [...files.values()].some((records) =>
      records.some((r) => Object.values(r).some(isSeedFile))
    )
  )
    plan.errors.push(
      'a record names a picture file, but there is no content service to store it in'
    )
  if (plan.errors.length) {
    throw new Error(
      `pikku db seed --from ${dir} found ${plan.errors.length} problem${plan.errors.length > 1 ? 's' : ''}, nothing written:\n- ${plan.errors.join('\n- ')}`
    )
  }
  const quote = (name: string) =>
    name
      .split('.')
      .map((part) => `"${part}"`)
      .join('.')
  const marker = (n: number) =>
    resolved.dialect === 'postgres' ? `$${n}` : '?'
  const toDriver = (value: unknown) =>
    typeof value === 'boolean' && resolved.dialect !== 'postgres'
      ? value
        ? 1
        : 0
      : value !== null && typeof value === 'object'
        ? JSON.stringify(value)
        : value
  type Sql = {
    all: (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>
    run: (sql: string, params: unknown[]) => Promise<void>
    exec: (sql: string) => Promise<void>
  }
  const apply = async (sql: Sql) => {
    const result: SeedFromResult = { created: {}, skipped: {} }
    const ids = new Map<string, unknown>()
    const copied: {
      bucket: string
      key: string
      visibility: 'public' | 'private'
    }[] = []
    const tableOfFile = new Map(plan.order.map((e) => [e.file, e.table]))
    const pkOf = (table: string) =>
      [...schema.get(table)!.values()].find((c) => c.pk)?.name
    const idOf = async (file: string, slug: string) => {
      const key = `${file}/${slug}`
      if (ids.has(key)) return ids.get(key)
      const table = tableOfFile.get(file)!
      const pk = pkOf(table)
      if (!pk)
        throw new Error(
          `${table} has no primary key, so ${key} cannot be referred to`
        )
      const rows = await sql.all(
        `SELECT ${quote(pk)} AS id FROM ${quote(table)} WHERE ${quote('slug')} = ${marker(1)}`,
        [slug]
      )
      if (!rows.length) throw new Error(`${key} does not exist`)
      ids.set(key, rows[0].id)
      return rows[0].id
    }
    await sql.exec('BEGIN')
    try {
      for (const { file, table, records } of plan.order) {
        result.created[file] = 0
        result.skipped[file] = 0
        for (const record of records) {
          const slug = record.slug as string
          const exists = await sql.all(
            `SELECT 1 AS one FROM ${quote(table)} WHERE ${quote('slug')} = ${marker(1)}`,
            [slug]
          )
          if (exists.length) {
            result.skipped[file]++
            continue
          }
          const names = Object.keys(record)
          const values: unknown[] = []
          // A text key has no default in the database: the app's own code gives
          // it one, so the seed does too. A numeric key counts up by itself.
          const key = [...schema.get(table)!.values()].find((c) => c.pk)
          if (
            key &&
            !(key.name in record) &&
            key.defaultValue == null &&
            /char|text|uuid/i.test(key.type)
          ) {
            names.unshift(key.name)
            values.push(randomUUID())
          }
          for (const name of Object.keys(record)) {
            const value = record[name]
            if (isSeedFile(value)) {
              const key = `seed/${table}/${slug}/${name}${extname(value.file)}`
              const real = realpathSync(insideFolder(dir, value.file)!)
              const inside = relative(realpathSync(dir), real)
              if (
                inside === '..' ||
                inside.startsWith(`..${sep}`) ||
                isAbsolute(inside)
              )
                throw new Error(
                  `${table}/${slug}: ${value.file} leads outside the folder`
                )
              const stored = await content!.copyFile({
                bucket: value.bucket,
                key,
                visibility: value.visibility,
                fromAbsolutePath: real,
              })
              if (!stored)
                throw new Error(
                  `${table}/${slug}: could not store ${value.file}`
                )
              copied.push({
                bucket: value.bucket,
                key,
                visibility: value.visibility,
              })
              values.push(key)
              continue
            }
            values.push(
              isSeedRef(value)
                ? await idOf(value.ref, value.slug)
                : toDriver(value)
            )
          }
          await sql.run(
            `INSERT INTO ${quote(table)} (${names.map(quote).join(', ')}) VALUES (${names.map((_, i) => marker(i + 1)).join(', ')})`,
            values
          )
          result.created[file]++
        }
      }
      await sql.exec('COMMIT')
    } catch (error) {
      await sql.exec('ROLLBACK').catch(() => {})
      // Pictures stored for records that were not written are removed again.
      for (const file of copied)
        await content?.deleteFile?.(file).catch(() => false)
      throw error
    }
    return result
  }
  if (resolved.dialect === 'sqlite') {
    const db = await openSqlite(resolved, resolved.dbFile)
    try {
      return await apply({
        all: async (q, p) =>
          db.prepare(q).all(...p) as Record<string, unknown>[],
        run: async (q, p) => {
          db.prepare(q).run(...p)
        },
        exec: async (q) => db.exec(q),
      })
    } finally {
      db.close()
    }
  }
  const viaClient = (client: {
    query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>
  }): Sql => ({
    all: async (q, p) =>
      (await client.query(q, p)).rows as Record<string, unknown>[],
    run: async (q, p) => {
      await client.query(q, p)
    },
    exec: async (q) => {
      await client.query(q)
    },
  })
  return withPostgresClient(resolved, (c) => apply(viaClient(c)))
}

export async function reset(
  resolved: ResolvedDb,
  rootDir: string
): Promise<void> {
  // eslint-disable-next-line node/no-process-env -- read at a spot with no VariablesService in reach; follow-up to thread one through
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `pikku db reset refused: NODE_ENV=production. This command only runs in dev.`
    )
  }

  if (resolved.dialect === 'sqlite') {
    const rel = relative(resolved.runtimeDir, resolved.dbFile)
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(
        `pikku db reset refused: resolved DB file (${resolved.dbFile}) is outside the runtime directory (${resolved.runtimeDir}). Override sqliteDb or set runtimeDir correctly.`
      )
    }
    await wipeSqlite(resolved, resolved.dbFile)
    return
  }

  if (resolved.mode === 'pglite') {
    if (!resolved.pgliteDir) {
      throw new Error('PGlite Postgres resolution is missing pgliteDir.')
    }
    const rel = relative(resolved.runtimeDir, resolved.pgliteDir)
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(
        `pikku db reset refused: resolved PGlite dir (${resolved.pgliteDir}) is outside the runtime directory (${resolved.runtimeDir}).`
      )
    }
    if (existsSync(resolved.pgliteDir)) {
      rmSync(resolved.pgliteDir, { recursive: true, force: true })
    }
    return
  }

  await withPostgresClient(resolved, async (client) => {
    const result = await client.query<{ schema_name: string }>(`
      SELECT schema_name
      FROM information_schema.schemata
      WHERE schema_name NOT IN ('information_schema', 'pg_catalog')
        AND schema_name NOT LIKE 'pg_toast%'
        AND schema_name NOT LIKE 'pg_temp_%'
    `)

    for (const { schema_name: schemaName } of result.rows) {
      await client.query(
        `DROP SCHEMA IF EXISTS ${quoteIdentifier(schemaName)} CASCADE`
      )
    }

    await client.query('CREATE SCHEMA IF NOT EXISTS public')
  })
}

// ── Annotations sidecar ───────────────────────────────────────────────────────

/**
 * Write the column annotations `db/tables.ts` declares to the
 * `annotations.gen.json` sidecar that the codegen and Studio
 * read. With no declaration there is nothing to annotate, so a sidecar left
 * from an earlier run is removed rather than kept classifying columns nothing
 * declares. Returns whether the sidecar changed on disk.
 */
function writeAnnotationsSidecar(
  genJsonFile: string,
  declaration: LoadedDeclaration | null
): boolean {
  const existing = existsSync(genJsonFile)
    ? readFileSync(genJsonFile, 'utf8')
    : null
  if (!declaration) {
    if (existing === null) return false
    rmSync(genJsonFile)
    return true
  }
  const next = JSON.stringify(declaration.annotations, null, 2) + '\n'
  if (existing === next) return false
  mkdirSync(dirname(genJsonFile), { recursive: true })
  writeFileSync(genJsonFile, next, 'utf8')
  return true
}

/**
 * `tracing` records db spans for the SQLite and Postgres-by-URL paths a served
 * project uses; the embedded PGlite is not wrapped.
 */
export async function createKysely<DB>(
  resolved: ResolvedDb,
  tracing?: Omit<TraceDriverOptions, 'system'>
): Promise<Kysely<DB>> {
  const coercionMap = await loadCoercionPlugin(resolved.coercionFile)
  const plugins = coercionMap
    ? [createCoercionPlugin({ map: coercionMap })]
    : []

  if (resolved.dialect === 'sqlite') {
    mkdirSync(dirname(resolved.dbFile), { recursive: true })
    return createSqliteKysely<DB>({
      db: await openSqlite(resolved, resolved.dbFile),
      camelCase: resolved.camelCase,
      plugins,
      tracing,
    })
  }

  if (resolved.mode === 'url') {
    const { Pool } = await import('pg')
    const pool = new Pool({
      connectionString: resolved.connectionString,
      max: 10,
    })
    return new Kysely<DB>({
      dialect: traceDialect(new PostgresDialect({ pool }), {
        ...tracing,
        system: 'postgresql',
      }),
      plugins: resolved.camelCase
        ? [new CamelCasePlugin(), ...plugins]
        : plugins,
    })
  }

  if (!resolved.pgliteDir) {
    throw new Error('PGlite Postgres resolution is missing pgliteDir.')
  }

  mkdirSync(dirname(resolved.pgliteDir), { recursive: true })
  return createPGliteKysely<DB>({
    db: await createEmbeddedPostgres(resolved, resolved.pgliteDir),
    camelCase: resolved.camelCase,
    plugins,
  })
}

export type DesiredAuthSchema = DesiredSchema

function isPostgresAuthDatabase(options: {
  database?: { type?: string }
}): boolean {
  return options.database?.type === 'postgres'
}

// The scratch database is a throwaway used only to compute the desired Better
// Auth schema and the migration-covered schema for drift detection. By default it
// is an in-memory PGlite instance — PGlite is real Postgres, so the
// introspection stays accurate, and it needs no `CREATEDB` privilege on the
// target server, which application roles (correctly) don't have. Naming a
// scratch server opts into throwaway databases there instead, which are far
// quicker to create than a PGlite instance is to boot. Its extensions are then
// the server's, not the ones `pgliteExtensions` declares.
async function withScratchPostgresDatabase<T>(
  context: PGliteExtensionContext,
  run: (scratchDb: OwnedPostgresClient) => Promise<T>
): Promise<T> {
  const serverUrl = scratchServerUrl()
  if (serverUrl) {
    return withScratchServerDatabase(serverUrl, (client, connectionString) =>
      run(Object.assign(client, { __connectionString: connectionString }))
    )
  }

  const scratchDb = await openPristineDatabase(
    (loadDataDir) => createEmbeddedPostgres(context, undefined, loadDataDir),
    () => createEmbeddedPostgres({ ...context, pgliteExtensions: [] })
  )
  try {
    return await run(pgliteAsClient(scratchDb))
  } catch (error) {
    throw explainMissingExtension(error, context.pgliteExtensions)
  } finally {
    if (!scratchDb.closed) {
      await scratchDb.close()
    }
  }
}

/** A Kysely over a scratch database, whichever of the two backs it. */
async function createScratchKysely(
  scratchDb: OwnedPostgresClient
): Promise<Kysely<any>> {
  if (scratchDb.__pglite) {
    return createPGliteKysely<any>({ db: scratchDb.__pglite, camelCase: true })
  }
  return new Kysely<any>({
    dialect: new PostgresDialect({
      pool: await createScratchPool(scratchDb.__connectionString!),
    }),
    plugins: [new CamelCasePlugin()],
  })
}

async function desiredPostgresAuthSchema(
  context: PGliteExtensionContext,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void }
): Promise<DesiredAuthSchema | null> {
  return withScratchPostgresDatabase(context, async (scratchDb) => {
    // Better Auth's migration codegen runs against the scratch database, not
    // the configured app database.
    const kysely = await createScratchKysely(scratchDb)

    try {
      const options = await loadAuthOptions({
        rootDir,
        sourceDirs,
        kysely,
        logger,
      })
      if (!options) return null

      const { runMigrations, compileMigrations } = await getAuthMigrations(
        options,
        'postgres'
      )
      await runMigrations()
      const tables = await postgresSchemaMap(scratchDb)
      const sql = await compileMigrations()
      return { tables, sql }
    } finally {
      await kysely.destroy()
    }
  })
}

export async function desiredAuthSchema(
  resolved: ResolvedDb,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void }
): Promise<DesiredAuthSchema | null> {
  const runtime = await loadSqliteRuntime()
  const db = runtime.open(':memory:')
  try {
    const kysely = createSqliteKysely({ db, camelCase: true })
    const options = await loadAuthOptions({
      rootDir,
      sourceDirs,
      kysely,
      logger,
    })
    if (!options) return null
    // The resolved database decides, not what the auth factory declared: a
    // starter's `type: 'sqlite'` must not send a Postgres project down the SQLite
    // path (see getAuthMigrations). A factory that declares postgres in a
    // project that is not on it is still an error.
    if (resolved.dialect === 'postgres') {
      return desiredPostgresAuthSchema(resolved, rootDir, sourceDirs, logger)
    }
    if (isPostgresAuthDatabase(options)) {
      throw new Error(
        'Better Auth database.type is postgres, but the resolved app database is not postgres.'
      )
    }
    const { runMigrations, compileMigrations } = await getAuthMigrations(
      options,
      'sqlite'
    )
    await runMigrations()
    const tables = await sqliteSchemaMap(db)
    const sql = await compileMigrations()
    return { tables, sql }
  } finally {
    db.close()
  }
}

/**
 * Run Better Auth's own migrator against `kysely`, if the project configures it.
 *
 * Separate from `desiredAuthSchema` because the auth tables are a prerequisite
 * of the runtime ones, not just a peer of them: both have to land in the same
 * throwaway database, in that order, for the scope tables' foreign keys onto
 * `user.id` to resolve.
 */
async function applyAuthSchema(
  kysely: Kysely<any>,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void },
  dialect: 'sqlite' | 'postgres'
): Promise<{ userTable: string } | null> {
  const options = await loadAuthOptions({
    rootDir,
    sourceDirs,
    kysely,
    logger,
  })
  if (!options) return null
  const { runMigrations } = await getAuthMigrations(options, dialect)
  await runMigrations()
  const user = options.user as { modelName?: unknown } | undefined
  return {
    userTable:
      typeof user?.modelName === 'string' && user.modelName
        ? snakeCase(user.modelName)
        : 'user',
  }
}

/** A runtime schema left out because nothing in the project creates what it needs. */
export interface SkippedRuntimeSchema {
  schema: string
  /** The prerequisite that was not there, as `table.column`. */
  requires: string
  owner: string
}

export interface DesiredRuntimeSchema extends DesiredSchema {
  skipped: SkippedRuntimeSchema[]
}

/**
 * The tables `@pikku/kysely`'s runtime services need, as declared.
 *
 * Materialized the same way the auth schema is: applied to a throwaway database
 * and introspected, so one declaration answers both "what should exist" and
 * "what SQL creates it" without a hand-written per-dialect copy.
 *
 * Auth goes into the same database first, because it is a prerequisite — the
 * scope tables grant to a user, so they reference the table Better Auth owns.
 * Its tables are subtracted from the result: they are covered by auth's own
 * source, and counting them twice would have `db generate` write them twice.
 *
 * A project with no auth configured is not an error here. It genuinely has no
 * scope tables, so the schemas that wanted them are left out and returned in
 * `skipped` — reported rather than dropped, because the tables they would have
 * recognised now have nothing to explain them.
 *
 * `services` narrows the declaration to the schemas the services a project's
 * code actually reaches own, for the caller that is about to write a migration:
 * a project with no agents should not carry `agent_threads` in its migrations
 * forever. Omit it and the whole declaration answers, which is what the caller
 * that is *recognising* tables wants — a table created by a service that has
 * since been dropped still has to read as a runtime table rather than as an
 * unexplained one.
 */
export async function desiredRuntimeSchema(
  resolved: ResolvedDb,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void },
  services?: ReadonlySet<string>
): Promise<DesiredRuntimeSchema> {
  const declared = services ? requiredPikkuSchemas(services) : pikkuSchemas
  const skipped: SkippedRuntimeSchema[] = []

  const collect = async (
    db: Kysely<any>,
    introspect: () => Promise<SchemaMap>
  ): Promise<{
    tables: SchemaMap
    schemas: PikkuSchema[]
    types: RequiredTypes
  }> => {
    const auth = await applyAuthSchema(
      db,
      rootDir,
      sourceDirs,
      logger,
      resolved.dialect
    )
    const userTable = auth?.userTable ?? 'user'
    const before = await introspect()

    const mapped = withUserTable(declared, userTable)
    const { types, unmet } = await resolveRequirements(db, mapped)
    for (const { schema, requirement } of unmet) {
      skipped.push({
        schema: schema.name,
        requires: `${requirement.table}.${requirement.column}`,
        owner: requirement.owner,
      })
    }
    const unavailable = new Set(unmet.map(({ schema }) => schema.name))
    const schemas = mapped.filter((s) => !unavailable.has(s.name))

    await applyPikkuSchemas(db, schemas)
    const after = await introspect()
    for (const table of before.keys()) after.delete(table)
    return { tables: after, schemas, types }
  }

  return withThrowawayKysely(resolved, async (kysely, introspect) => {
    const { tables, schemas, types } = await collect(kysely, introspect)
    return {
      tables,
      sql: compilePikkuSchemas(
        kysely,
        schemas,
        types,
        resolved.dialect === 'postgres' ? resolved.schema : undefined
      ),
      skipped,
    }
  })
}

/**
 * Run `work` against an empty database of the project's dialect, thrown away
 * afterwards.
 *
 * What lets one declaration answer for every engine: the sources that declare
 * rather than ship SQL apply themselves here and read back what they created.
 * Both engines are embedded, so nothing is touched.
 */
async function withThrowawayKysely<T>(
  resolved: ResolvedDb,
  work: (db: Kysely<any>, introspect: () => Promise<SchemaMap>) => Promise<T>
): Promise<T> {
  if (resolved.dialect === 'sqlite') {
    const runtime = await loadSqliteRuntime()
    const db = runtime.open(':memory:')
    try {
      return await work(createSqliteKysely({ db, camelCase: true }), () =>
        sqliteSchemaMap(db)
      )
    } finally {
      db.close()
    }
  }

  return withScratchPostgresDatabase(resolved, async (db) => {
    const kysely = await createScratchKysely(db)
    try {
      return await work(kysely, () => postgresSchemaMap(db))
    } finally {
      await kysely.destroy()
    }
  })
}

export async function introspectSchema(
  resolved: ResolvedDb
): Promise<SchemaMap> {
  if (resolved.dialect === 'sqlite') {
    const db = await openSqlite(resolved, resolved.dbFile)
    try {
      return await sqliteSchemaMap(db)
    } finally {
      db.close()
    }
  }
  return withPostgresClient(resolved, async (client) => {
    const intro = new PostgresIntrospector(client)
    try {
      return await introspectorToMap(intro)
    } finally {
      await intro.close()
    }
  })
}

/**
 * Read the database that exists: the live one, or a throwaway one the
 * migrations were replayed into.
 */
async function withCoveredSqlite<T>(
  resolved: ResolvedSqliteDb,
  read: (db: SyncSqliteDatabase) => T | Promise<T>
): Promise<T> {
  const db = await openSqlite(resolved, ':memory:')
  try {
    try {
      await migrate(
        new SqliteMigrationExecutor(db),
        resolved.migrationsDir,
        REPLAY
      )
    } catch (error) {
      throw explainMissingSqliteExtension(error, resolved)
    }
    return await read(db)
  } finally {
    db.close()
  }
}

/** {@link withCoveredSqlite}, for Postgres. */
async function withCoveredPostgres<T>(
  resolved: ResolvedPostgresDb,
  read: (client: OwnedPostgresClient) => Promise<T>
): Promise<T> {
  return withScratchPostgresDatabase(resolved, async (client) => {
    await migrate(
      new PostgresMigrationExecutor(client),
      resolved.migrationsDir,
      REPLAY
    )
    return read(client)
  })
}

const coveredSqliteSchema = (
  resolved: ResolvedSqliteDb,
  indexes?: Map<string, string[]>
): Promise<SchemaMap> =>
  withCoveredSqlite(resolved, (db) => sqliteSchemaMap(db, indexes))

/** The schema that exists: what the migrations alone define, or what the live database holds. */
async function coveredSchema(
  resolved: ResolvedDb,
  columnIndexes?: Map<string, string[]>
): Promise<SchemaMap> {
  switch (resolved.dialect) {
    case 'sqlite':
      return coveredSqliteSchema(resolved, columnIndexes)
    case 'postgres':
      return coveredPostgresSchema(resolved)
  }
}

/**
 * The last replay in this process. One command asks for the covered schema
 * several times, and the answer only changes when the migrations do.
 */
let lastPostgresReplay: { key: string; schema: SchemaMap } | undefined

/** Everything a replay depends on, the migrations by content. */
function replayKey(
  migrationsDir: string,
  context: PGliteExtensionContext
): string {
  const files = existsSync(migrationsDir)
    ? readdirSync(migrationsDir)
        .filter((name) => name.endsWith('.sql'))
        .sort()
        .map((name) => [name, readFileSync(join(migrationsDir, name), 'utf8')])
    : []
  return JSON.stringify([
    migrationsDir,
    context.rootDir,
    context.pgliteExtensions,
    scratchServerUrl(),
    files,
  ])
}

async function coveredPostgresSchema(
  resolved: ResolvedPostgresDb
): Promise<SchemaMap> {
  const key = replayKey(resolved.migrationsDir, resolved)
  if (lastPostgresReplay?.key !== key) {
    const schema = await withCoveredPostgres(resolved, postgresSchemaMap)
    lastPostgresReplay = { key, schema }
  }
  // A copy, so a caller that edits what it is handed cannot change the next one's.
  return structuredClone(lastPostgresReplay.schema)
}

export interface SchemaDriftResult {
  /** In the migrations, absent from the database — it is behind. */
  missingTables: string[]
  missingColumns: { table: string; columns: string[] }[]
  /**
   * In the database and absent from the migrations, but declared by the pikku
   * runtime — created by a service at boot rather than written down.
   */
  runtimeTables: string[]
  /** In the database, absent from the migrations — nobody wrote it down. */
  extraTables: string[]
  /**
   * Runtime schemas that could not be materialized, so their tables were not
   * recognisable — the reason an `extraTables` entry may be a runtime table in
   * disguise.
   */
  skippedRuntimeSchemas: SkippedRuntimeSchema[]
  inSync: boolean
}

/**
 * Compare the schema the migration files define against the one the configured
 * database actually has.
 *
 * The two halves are asymmetric and must stay that way. Something missing from
 * the database is a database that is behind — the fix only ever adds, so it is
 * safe to automate. Something present in the database but absent from the
 * migrations is a table nobody wrote down: a runtime that created its own at
 * boot, or the remains of a reverted branch. Dropping those is how data gets
 * lost, so they are reported and never acted on.
 *
 * The pikku runtime declares tables of its own, and they are used here to
 * recognise rather than to require. A project that never constructs the
 * workflow or AI services should not be told it is missing their tables, so
 * absence is not a finding. Presence is: a runtime table in the database that
 * no migration creates gets reported as such, separately from the genuinely
 * unexplained ones, because for those the remedy is known — `db generate`
 * writes them down.
 */
export async function computeSchemaDrift(
  resolved: ResolvedDb,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void }
): Promise<SchemaDriftResult> {
  const covered = await coveredSchema(resolved)
  const actual = await introspectSchema(resolved)

  const { missingTables, missingColumns } = diffSchemas(covered, actual)

  // Compare on the full name. A migration that names no schema lands in
  // whichever one is default, so a BARE covered name still matches a qualified
  // table — but a QUALIFIED one must match exactly. Relaxing that second case
  // hides the failure this is here to catch: a second copy of a table in the
  // wrong schema (`public.orders` shadowing `app.orders`) would otherwise look
  // like the table the migrations created.
  const coveredFull = new Set(covered.keys())
  const coveredBare = new Set(
    [...covered.keys()].filter((t) => !t.includes('.'))
  )
  const unrecorded = [...actual.keys()].filter(
    (t) => !coveredFull.has(t) && !coveredBare.has(t.split('.').pop()!)
  )

  const runtime = await desiredRuntimeSchema(
    resolved,
    rootDir,
    sourceDirs,
    logger
  )
  const runtimeTables = unrecorded.filter((t) =>
    runtime.tables.has(t.split('.').pop()!)
  )
  const extraTables = unrecorded.filter((t) => !runtimeTables.includes(t))

  return {
    missingTables,
    missingColumns,
    runtimeTables,
    extraTables,
    skippedRuntimeSchemas: runtime.skipped,
    inSync: missingTables.length === 0 && missingColumns.length === 0,
  }
}

export type BaselineResult =
  | { status: 'behind'; drift: SchemaDriftResult }
  | { status: 'recorded'; recorded: string[] }

/**
 * Record the pending migrations as applied, for a database that already has
 * what they describe.
 *
 * The situation this exists for: a runtime created its tables at boot, and the
 * migration writing them down was authored afterwards. Every existing
 * deployment already has those tables, so running that migration fails; not
 * running it leaves the history claiming the schema is something else.
 *
 * Guarded by the same question `db check` answers. If the database is behind
 * its migrations in any way then the premise is false — the tables are not all
 * there — and recording them would hide a real gap behind a history that says
 * everything is applied. So it refuses and hands back the drift.
 */
export async function baseline(
  resolved: ResolvedDb,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void }
): Promise<BaselineResult> {
  const drift = await computeSchemaDrift(resolved, rootDir, sourceDirs, logger)
  if (!drift.inSync) return { status: 'behind', drift }

  if (resolved.dialect === 'sqlite') {
    mkdirSync(dirname(resolved.dbFile), { recursive: true })
    const db = await openSqlite(resolved, resolved.dbFile)
    try {
      const recorded = await baselineMigrations(
        new SqliteMigrationExecutor(db),
        resolved.migrationsDir
      )
      return { status: 'recorded', recorded }
    } finally {
      db.close()
    }
  }

  return withPostgresClient(resolved, async (client) => {
    const recorded = await baselineMigrations(
      new PostgresMigrationExecutor(client),
      resolved.migrationsDir
    )
    return { status: 'recorded', recorded }
  })
}

export interface AuthDriftResult {
  hasAuth: boolean
  inSync: boolean
  missingTables: string[]
  missingColumns: { table: string; columns: string[] }[]
}

export async function computeAuthDrift(
  resolved: ResolvedDb,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void }
): Promise<AuthDriftResult> {
  const desired = await desiredAuthSchema(resolved, rootDir, sourceDirs, logger)
  if (!desired) {
    return {
      hasAuth: false,
      inSync: true,
      missingTables: [],
      missingColumns: [],
    }
  }
  const actual = await introspectSchema(resolved)
  const { missingTables, missingColumns } = diffSchemas(desired.tables, actual)
  return {
    hasAuth: true,
    inSync: missingTables.length === 0 && missingColumns.length === 0,
    missingTables,
    missingColumns,
  }
}

function nextMigrationFile(migrationsDir: string, label: string): string {
  mkdirSync(migrationsDir, { recursive: true })
  let max = 0
  try {
    for (const file of readdirSync(migrationsDir)) {
      const m = /^(\d+)/.exec(file)
      if (m) max = Math.max(max, parseInt(m[1], 10))
    }
  } catch {
    max = 0
  }
  const num = String(max + 1).padStart(4, '0')
  return join(migrationsDir, `${num}-${label}.sql`)
}

/**
 * Apply a declaration to an empty database and read back what it creates.
 *
 * A declaration may point a foreign key at a table outside itself: one a
 * hand-written migration made, a `declareOnly` table, or Better Auth's `user`.
 * Those have to exist for the engine to accept the DDL, so each one the
 * declaration references is created here first, with the type the migrations
 * gave it, and left out of the result.
 *
 * A stand-in instead of the real tables, because the real ones can't be here:
 * the migrations may already create the very tables being declared.
 */
export const materializeWith =
  (resolved: ResolvedDb): Materialize =>
  (declaration, covered, schemaName) =>
    materializeDeclaration(resolved, declaration, covered, schemaName)

async function materializeDeclaration(
  resolved: ResolvedDb,
  { schema: source, owners }: LoadedDeclaration,
  covered: SchemaMap,
  schemaName: string | undefined
): ReturnType<Materialize> {
  const refusals: string[] = []
  const notes: string[] = []
  const standIns = new Map<string, ColumnInfo[]>()

  // The scratch schema needs a typed placeholder for a migration-owned formula.
  // Never emit that placeholder into a migration.
  const schema = { ...source, tables: { ...source.tables } }
  const manual: { table: string; column: string; existing: ColumnInfo }[] = []
  for (const [logical, declaration] of Object.entries(source.tables)) {
    if (declaration.declareOnly) continue
    const table = snakeCase(logical)
    const columns = { ...declaration.columns }
    for (const [name, field] of Object.entries(declaration.columns)) {
      if (field.computed !== true) continue
      const column = snakeCase(name)
      const existing = coveredTable(covered, table, schemaName)?.get(column)
      if (!existing?.generated) {
        refusals.push(
          `${table}.${column} declares computed: true but ${existing ? 'the column is writable' : 'no migration creates it'}. Create a generated column in a migration or provide a computed expression.`
        )
        continue
      }
      manual.push({ table, column, existing })
      columns[name] = { ...field, computed: undefined, stored: undefined }
      schema.tables[logical] = { ...declaration, columns }
    }
  }

  for (const { table, column } of tableRequirements(schema.tables)) {
    const info = coveredTable(covered, table, schemaName)?.get(column)
    if (!info) {
      refusals.push(
        `${owners?.[table] ?? TABLES_FILE} references ${table}.${column}, which neither it nor any migration creates.`
      )
      continue
    }
    standIns.set(table, [...(standIns.get(table) ?? []), info])
  }
  if (refusals.length > 0) return { refusals, notes }

  return withThrowawayKysely(resolved, async (db, introspect) => {
    const physical = db.withoutPlugins()
    for (const [table, columns] of standIns) {
      await columns
        .reduce(
          (builder, { name, type }, index) =>
            builder.addColumn(name, sql.raw(type), (col) =>
              index === 0 ? col.primaryKey() : col.unique()
            ),
          physical.schema.createTable(table)
        )
        .execute()
    }
    const before = await introspect()

    let types: RequiredTypes
    try {
      await applyPikkuSchemas(db, [schema])
      types = (await resolveRequirements(db, [schema])).types
    } catch (error: any) {
      return {
        refusals: [
          `${TABLES_FILE} does not apply on ${resolved.dialect}: ${error.message}.`,
        ],
        notes,
      }
    }

    const tables = await introspect()
    for (const table of before.keys()) tables.delete(table)
    for (const { table, column, existing } of manual) {
      const field = tables.get(table)!.get(column)!
      field.generated = true
      field.generationExpression = existing.generationExpression
      field.generationStored = existing.generationStored
    }
    const desiredSql = compilePikkuSchemas(db, [schema], types, schemaName)
    // Last, because the probes add tables to the throwaway database.
    refusals.push(
      ...(await runDeclaredSql(db, schema.tables)).map(
        (problem) => `${TABLES_FILE}: ${problem}`
      )
    )
    return {
      desired: { tables, sql: desiredSql },
      refusals,
      notes,
    }
  })
}

/**
 * Apply a migration that has not been written to a copy of the real ones.
 *
 * Copied rather than written in place and removed, so a crash halfway leaves the
 * project's migrations as they were.
 */
async function rehearseOnCopy(
  resolved: ResolvedDb,
  bodies: string[]
): Promise<SchemaMap | { problem: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-rehearsal-'))
  try {
    if (existsSync(resolved.migrationsDir)) {
      cpSync(resolved.migrationsDir, dir, { recursive: true })
    }
    for (const body of bodies) {
      writeFileSync(
        nextMigrationFile(dir, APP_TABLES_SOURCE),
        `${body}\n`,
        'utf8'
      )
    }
    return await coveredSchema({
      ...resolved,
      migrationsDir: dir,
    } as ResolvedDb)
  } catch (error: any) {
    return {
      problem:
        `The migration for ${TABLES_FILE} does not apply on top of the existing ones: ${error.message}. ` +
        `Change the declaration so it can be added to what exists, or a person writes that step in ` +
        `${relative(resolved.rootDir, resolved.migrationsDir)}.`,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The migration files, replayed, as what a plan is made against. */
export function planTarget(resolved: ResolvedDb): PlanTarget {
  const project = {
    schema: resolved.dialect === 'postgres' ? resolved.schema : undefined,
    rootDir: resolved.rootDir,
    migrationsDir: resolved.migrationsDir,
  }
  const wrong = (dialect: string): never => {
    throw new Error(
      `The project's database is ${resolved.dialect}, not ${dialect}`
    )
  }
  return {
    ...project,
    dialect: resolved.dialect,
    readSqlite: async (read) =>
      resolved.dialect === 'sqlite'
        ? withCoveredSqlite(resolved, read)
        : wrong('sqlite'),
    readPostgres: async (read) =>
      resolved.dialect === 'postgres'
        ? withCoveredPostgres(resolved, read)
        : wrong('postgres'),
    readSchema: (columnIndexes) => coveredSchema(resolved, columnIndexes),
    ...(resolved.dialect === 'postgres' && resolved.mode === 'url'
      ? {
          serverVersion: () =>
            withPostgresClient(resolved, async (client) => {
              const { rows } = await client.query<{ v: string }>(
                "select current_setting('server_version_num') as v"
              )
              return rows[0]?.v ?? ''
            }),
        }
      : {}),
    rehearse: (bodies) => rehearseOnCopy(resolved, bodies),
    keep: async (label, sql) => {
      const file = nextMigrationFile(resolved.migrationsDir, label)
      writeFileSync(file, sql, 'utf8')
      return file
    },
  }
}

/** Whether the migrations cover `db/tables.ts`, for commands that do not write them. */
export interface DeclaredTablesDrift {
  pending: boolean
  refusals: string[]
  /** Changes that wait for approval: `db generate --allowDestructive`. */
  destructive: string[]
  /** Why a pending migration changes constraints that exist (a stale check, a changed bound). */
  notes: string[]
}

export async function declaredSqliteConstraintNotice(
  resolved: ResolvedDb,
  addons: AddonDeclaration[] = []
): Promise<string | undefined> {
  if (resolved.dialect !== 'sqlite') return undefined
  const declaration = await loadMergedDeclaration(
    resolved.rootDir,
    resolved.outDir,
    addons,
    { dialect: resolved.dialect }
  )
  if (!declaration) return undefined
  // What the migrations already enforce comes from replaying them, as the
  // declaration is compared with elsewhere.
  const covered = await coveredSchema(resolved)
  return sqliteConstraintNotice(
    declaration.schema.tables,
    (table, column) => covered.get(table)?.get(column)?.checks
  )
}

export async function computeDeclaredTablesDrift(
  resolved: ResolvedDb,
  addons: AddonDeclaration[] = []
): Promise<DeclaredTablesDrift> {
  const plan = await planDeclaredTables(
    planTarget(resolved),
    await loadMergedDeclaration(resolved.rootDir, resolved.outDir, addons, {
      dialect: resolved.dialect,
    }),
    [],
    { materialize: materializeWith(resolved) }
  )
  return {
    pending: Boolean(plan?.bodies.length || plan?.destructive.length),
    refusals: plan?.refusals ?? [],
    destructive: plan?.destructive.map((d) => d.what) ?? [],
    notes: plan?.bodies.length ? (plan.notes ?? []) : [],
  }
}

/**
 * Every schema source the project has, in the order they must be applied.
 *
 * Auth comes first because the runtime's scope tables reference its `user`
 * table. Addon tables are not a source: they are declared, and join the app's
 * own declaration.
 */
export async function schemaSources(
  resolved: ResolvedDb,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void },
  services?: ReadonlySet<string>
): Promise<SchemaSource[]> {
  const sources: SchemaSource[] = []

  const auth = await desiredAuthSchema(resolved, rootDir, sourceDirs, logger)
  if (auth) {
    sources.push({
      name: 'better-auth',
      desired: auth,
      origin: 'pikkuBetterAuth (Better Auth)',
    })
  }

  const runtime = await desiredRuntimeSchema(
    resolved,
    rootDir,
    sourceDirs,
    logger,
    services
  )
  if (runtime.tables.size > 0) {
    sources.push({
      name: 'pikku-runtime',
      desired: runtime,
      origin: "@pikku/kysely's runtime services",
      schema: resolved.dialect === 'postgres' ? resolved.schema : undefined,
    })
  }

  return sources
}

/**
 * Write a migration for every schema source the migrations do not yet cover.
 *
 * Three cases per source, and the distinction matters. Fully covered is
 * nothing to do. Nothing covered writes the source's own SQL verbatim, which is
 * the one case where the source knows better than any diff — it carries the
 * indexes, constraints and ordering a table-and-column comparison cannot see.
 * Partially covered writes the delta, because re-emitting the whole schema
 * would fail on the tables that already exist.
 *
 * The delta is itself two different things, and only one of them is a diff. A
 * table the migrations already have but a column short is a genuine alteration,
 * so it becomes `ALTER TABLE … ADD COLUMN`. A table they do not have at all —
 * what enabling a Better Auth plugin produces — has
 * nothing to diff against, so it is lifted verbatim out of the source's own SQL
 * for the same reason the first-time case is: the column map it would otherwise
 * be rendered from knows nothing about keys, constraints or indexes.
 *
 * Migrations are written one file per source, numbered in dependency order, so
 * a project can review and apply them independently.
 */
export async function generateMigrations(
  resolved: ResolvedDb,
  rootDir: string,
  sourceDirs: string[],
  logger: { error: (msg: string) => void },
  addons: AddonDeclaration[] = [],
  services?: ReadonlySet<string>,
  options: {
    allowDestructive?: boolean
    /** The changes a person was shown and said yes to. Without it, all of them. */
    approved?: string[]
  } = {}
): Promise<GenerateResult> {
  return planMigrations(
    planTarget(resolved),
    await declaredSchemas(
      resolved,
      rootDir,
      sourceDirs,
      logger,
      addons,
      services
    ),
    options
  )
}

/** Everything the project declares, as `planMigrations` takes it. */
async function declaredSchemas(
  resolved: ResolvedDb,
  ...[rootDir, sourceDirs, logger, addons = [], services]: DropFirst<
    Parameters<typeof generateMigrations>
  >
) {
  // Read and checked first: a retired or unreadable declaration refuses the
  // whole command, so no source's migration may be written before it does.
  const declaration = await loadMergedDeclaration(
    resolved.rootDir,
    resolved.outDir,
    addons,
    { dialect: resolved.dialect }
  )
  const sources = await schemaSources(
    resolved,
    rootDir,
    sourceDirs,
    logger,
    services
  )
  return { sources, declaration, materialize: materializeWith(resolved) }
}

/**
 * Work out everything the project declares, for a build to carry: what
 * `updateFromDeclaredSchema` compares a database with where there is no project.
 *
 * No database is asked, so a table the declaration points at has to come from
 * the declaration, a source, or a migration file.
 */
export async function declareSchema(
  resolved: ResolvedDb,
  ...[rootDir, sourceDirs, logger, addons, services]: DropFirst<
    Parameters<typeof generateMigrations>
  >
): Promise<DeclaredSchema> {
  const engine = resolved.dialect
  const placed =
    resolved.dialect === 'postgres'
      ? { ...resolved, schema: SCHEMA_PLACEHOLDER }
      : resolved
  const placedIn =
    resolved.dialect === 'postgres' ? SCHEMA_PLACEHOLDER : undefined
  try {
    const { sources, declaration, materialize } = await declaredSchemas(
      placed,
      rootDir,
      sourceDirs,
      logger,
      addons,
      services
    )
    let desired: DesiredSchema = { tables: new Map(), sql: '' }
    if (declaration) {
      const covered = (migrated?: SchemaMap): SchemaMap =>
        new Map(
          [
            ...(migrated ?? []),
            ...sources.flatMap(({ desired }) => [...desired.tables]),
          ].map(([key, columns]) => {
            const table = key.split('.').at(-1)!
            return [
              placedIn ? qualifiedTableKey(placedIn, table) : table,
              columns,
            ]
          })
        )
      let result = await materialize(declaration, covered(), placedIn)
      if (result.refusals.length > 0 && existsSync(resolved.migrationsDir)) {
        result = await materialize(
          declaration,
          covered(await coveredSchema(resolved)),
          placedIn
        )
      }
      if (!result.desired || result.refusals.length > 0) {
        return { engine, problems: result.refusals }
      }
      desired = result.desired
    }
    const written: DeclaredSchema = {
      engine,
      ...(resolved.dialect === 'postgres' && resolved.schema
        ? { schema: resolved.schema }
        : {}),
      sources: sources.map(({ name, origin, desired }) => ({
        name,
        origin,
        ...writeSchema(desired),
      })),
      declaration,
      declared: writeSchema(desired),
      records: migrationRecords(resolved.migrationsDir),
    }
    return written
  } catch (error: any) {
    return { engine, problems: [error.message] }
  }
}

/**
 * Bring the configured database into line with everything that declares tables,
 * comparing with the database itself and applying what is missing. No migration
 * file is read as the truth and none is written, so a database that got here by
 * any route is taken as it is.
 *
 * All of it is one transaction. A refusal, or a change that loses data and was
 * not approved, leaves the database untouched, the additions included: half an
 * update is a schema nobody declared.
 */
export async function updateDatabase(
  resolved: ResolvedDb,
  ...[rootDir, sourceDirs, logger, addons, services, options]: DropFirst<
    Parameters<typeof generateMigrations>
  >
): Promise<GenerateResult> {
  const plan = async (live: LiveDatabase) => {
    const target = liveTarget(live, {
      schema: resolved.dialect === 'postgres' ? resolved.schema : undefined,
      rootDir: resolved.rootDir,
      migrationsDir: resolved.migrationsDir,
    })
    return planMigrations(
      target,
      await declaredSchemas(
        resolved.dialect === 'postgres'
          ? { ...resolved, schema: target.schema }
          : resolved,
        rootDir,
        sourceDirs,
        logger,
        addons,
        services
      ),
      options
    )
  }
  if (resolved.dialect === 'sqlite') {
    mkdirSync(dirname(resolved.dbFile), { recursive: true })
    const db = await openSqlite(resolved, resolved.dbFile)
    try {
      return await updateLiveDatabase({ dialect: 'sqlite', db }, plan)
    } finally {
      db.close()
    }
  }
  return withPostgresClient(resolved, (client) =>
    updateLiveDatabase(
      { dialect: 'postgres', client, schema: resolved.schema },
      plan
    )
  )
}

type DropFirst<T extends unknown[]> = T extends [unknown, ...infer Rest]
  ? Rest
  : never
