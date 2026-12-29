/**
 * The command line a shipped standalone artifact answers on.
 *
 * A hosted deploy has a control plane to run migrations and read state; a
 * standalone artifact is a file on a machine, and the operator holding it has
 * nothing but the process itself. Without this, applying a migration to the
 * database the bundle opens means installing the CLI and a checkout beside it
 * on the production host, which is the thing shipping a single bundle was
 * supposed to remove.
 *
 * The set is deliberately small. `serve` is the default so `node bundle.js`
 * keeps meaning what it has always meant, and every other command exits rather
 * than opening a port.
 *
 * Notably absent is a way to invoke an RPC. A running server already answers
 * them over its own wire with auth, sessions and middleware applied; an
 * in-process invoke would answer them with none of that, which on a production
 * box is a way to run any function as nobody.
 */
import type { MigrationExecutor } from '@pikku/migrator-sql'
import type { PostgresMigrationClient } from '@pikku/migrator-sql/postgres'
import type {
  DeclaredSchema,
  updateFromDeclaredSchema as UpdateFromDeclaredSchema,
} from '@pikku/kysely/update'

/** Where the migrations live, when the operator has moved them. */
export const MIGRATIONS_DIR_ENV = 'PIKKU_MIGRATIONS_DIR'

interface StandaloneDbBase {
  migrationsDir: string
  /** What the build declares, for `db update`. The build puts it in the entry. */
  declaredSchema?: unknown
}

export interface StandaloneSqliteDb extends StandaloneDbBase {
  engine: 'sqlite'
  /** The file the app itself opens, so a migration cannot target another one. */
  databaseFile: string
  /**
   * The loadable extensions the app opens it with, so a migration creating a
   * vec0 table finds the module the app will read it through.
   */
  extensions?: string[]
}

/**
 * The postgres.js tagged template the app is already connected through.
 *
 * Taken rather than constructed so a migration runs on the app's own pool: a
 * second connection would need the credentials resolved twice and could reach a
 * different database than the one the next `serve` opens.
 */
export interface PostgresSql {
  unsafe(
    query: string,
    parameters?: unknown[]
  ): Promise<any> & {
    simple(): Promise<any>
  }
  begin<T>(handler: (sql: PostgresSql) => Promise<T>): Promise<T>
  /** One connection of the pool, for a transaction that spans calls. */
  reserve(): Promise<PostgresSql & { release(): void }>
}

export interface StandalonePostgresDb extends StandaloneDbBase {
  engine: 'postgres'
  sql: PostgresSql
}

export type StandaloneDb = StandaloneSqliteDb | StandalonePostgresDb

const DB_ACTIONS = ['update', 'migrate', 'status'] as const
type DbAction = (typeof DB_ACTIONS)[number]
const isDbAction = (action: string | undefined): action is DbAction =>
  DB_ACTIONS.some((known) => known === action)

export type StandaloneCommand =
  | { kind: 'serve' }
  | {
      kind: 'db'
      action: DbAction
      /** Apply changes that lose data. */
      allowDestructive?: boolean
    }
  | { kind: 'backup'; destination: string }
  | { kind: 'exit'; code: number }

export interface ParseOptions {
  version: string
  /** False for a build with no database, whose db commands cannot be answered. */
  hasDb: boolean
  engine?: 'sqlite' | 'postgres'
  write?: (line: string) => void
}

const usage = (hasDb: boolean, engine?: 'sqlite' | 'postgres'): string =>
  [
    'Usage: <bundle> [command]',
    '',
    '  serve            Start the server. The default when no command is given.',
    '  version          Print the version this artifact was built from.',
    '  help             Print this.',
    ...(hasDb
      ? [
          '',
          '  db update        Compare the database with the tables this version declares, and apply what differs.',
          '                   A change that loses data is refused unless --allow-destructive is given.',
          '  db migrate       Apply pending migrations to the database this build opens.',
          '                   A migration marked destructive is refused unless --allow-destructive is given.',
          '  db status        List applied and pending migrations.',
          ...(engine === 'sqlite'
            ? ['  backup <path>    Copy the database to <path>, consistently.']
            : []),
        ]
      : []),
    '',
    'Environment:',
    `  ${MIGRATIONS_DIR_ENV}   Migrations directory, when not the one beside the bundle.`,
  ].join('\n')

export function parseStandaloneCommand(
  argv: string[],
  options: ParseOptions
): StandaloneCommand {
  const write = options.write ?? ((line: string) => console.log(line))
  const [command, ...rest] = argv

  if (command === undefined || command === 'serve') return { kind: 'serve' }

  if (command === 'version' || command === '--version' || command === '-v') {
    write(options.version)
    return { kind: 'exit', code: 0 }
  }

  if (command === 'help' || command === '--help' || command === '-h') {
    write(usage(options.hasDb, options.engine))
    return { kind: 'exit', code: 0 }
  }

  const needsDb = command === 'db' || command === 'backup'
  if (needsDb && !options.hasDb) {
    write(
      `This build opens no database, so there is nothing for \`${command}\` to act on.`
    )
    return { kind: 'exit', code: 1 }
  }

  if (command === 'db') {
    const action = rest[0]
    if (isDbAction(action)) {
      const flags = rest.slice(1)
      const unknown = flags.filter((flag) => flag !== '--allow-destructive')
      if (unknown.length > 0 || (action === 'status' && flags.length > 0)) {
        write(`Unknown option for db ${action}: ${(unknown[0] ?? flags[0])!}.`)
        return { kind: 'exit', code: 1 }
      }
      return flags.length > 0
        ? { kind: 'db', action, allowDestructive: true }
        : { kind: 'db', action }
    }
    write(
      action === undefined
        ? 'db needs an action: update, migrate or status.'
        : `Unknown db action: ${action}. Expected update, migrate or status.`
    )
    return { kind: 'exit', code: 1 }
  }

  if (command === 'backup') {
    // Postgres has pg_dump, which understands roles, extensions and large
    // objects that copying bytes out from in here would silently drop. Offering
    // the word for both engines would promise a backup on one of them that is
    // not one.
    if (options.engine !== 'sqlite') {
      write(
        'backup is for the SQLite builds, whose database is a file this process owns. Use pg_dump against DATABASE_URL.'
      )
      return { kind: 'exit', code: 1 }
    }
    const destination = rest[0]
    if (!destination) {
      write('backup needs a path to write the copy to.')
      return { kind: 'exit', code: 1 }
    }
    return { kind: 'backup', destination }
  }

  write(
    `Unknown command: ${command}\n\n${usage(options.hasDb, options.engine)}`
  )
  return { kind: 'exit', code: 1 }
}

/**
 * The migrations directory, honouring an operator who keeps them elsewhere.
 *
 * `bundleDir` is where the build put them, which is the same `db/<engine>/`
 * path Pikku Studio Cloud's build container stages into an artifact — so an artifact from
 * either producer answers `db migrate` without being told where to look.
 */
export const resolveMigrationsDir = (
  bundleDir: string,
  env: Record<string, string | undefined> = process.env
): string => env[MIGRATIONS_DIR_ENV] ?? bundleDir

/**
 * The migration executor for whichever database this build opens.
 *
 * Both drivers are reached by dynamic import so a SQLite build never carries
 * the Postgres one into its bundle, and vice versa.
 */
const executorFor = async (
  db: StandaloneDb
): Promise<{
  executor: MigrationExecutor
  close: () => void
  /** Checks a migration's preconditions against the database before it runs. */
  beforeMigration?: (name: string, sql: string) => Promise<void>
}> => {
  if (db.engine === 'sqlite') {
    const { SqliteMigrationExecutor, loadSqliteRuntime } =
      await import('@pikku/migrator-sql/sqlite')
    const runtime = await loadSqliteRuntime()
    const handle = runtime.open(db.databaseFile, {
      extensions: db.extensions,
    })
    return {
      executor: new SqliteMigrationExecutor(handle),
      close: () => handle.close(),
    }
  }

  const { PostgresMigrationExecutor } =
    await import('@pikku/migrator-sql/postgres')
  const { checkProbeHook, postgresProbeExecutor } =
    await import('@pikku/migrator-sql')
  const client = postgresClient(db.sql)
  return {
    executor: new PostgresMigrationExecutor(client),
    close: () => {},
    // A check a migration adds is first tried on the rows the table has.
    beforeMigration: checkProbeHook('postgres', postgresProbeExecutor(client)),
  }
}

/**
 * A `PostgresMigrationClient` over the app's own postgres.js connection.
 *
 * `begin` is what makes a failed migration roll back: postgres.js hands the
 * handler a single reserved connection, so the DDL and the bookkeeping row are
 * one transaction rather than statements a pool may spread across three.
 *
 * `simple()` on the plain path is deliberate — a migration file is many
 * statements, and the extended protocol accepts only one per message.
 */
const postgresClient = (sql: PostgresSql): PostgresMigrationClient => ({
  async query<T = unknown>(text: string, params?: unknown[]) {
    const rows = (await sql.unsafe(text, params ?? [])) as T[]
    return { rows }
  },
  async exec(text: string) {
    return sql.unsafe(text).simple()
  },
  begin<T>(handler: (client: PostgresMigrationClient) => Promise<T>) {
    return sql.begin((tx) => handler(postgresClient(tx)))
  },
})

export interface CommandOutput {
  write(line: string): void
}

const stdout: CommandOutput = { write: (line) => console.log(line) }

/** Run `work` on one connection, which is what a transaction needs. */
const withUpdateDatabase = async <T>(
  db: StandaloneDb,
  work: (database: Parameters<typeof UpdateFromDeclaredSchema>[0]) => Promise<T>
): Promise<T> => {
  if (db.engine === 'sqlite') {
    const { loadSqliteRuntime } = await import('@pikku/migrator-sql/sqlite')
    const runtime = await loadSqliteRuntime()
    const handle = runtime.open(db.databaseFile, { extensions: db.extensions })
    try {
      return await work({ dialect: 'sqlite', db: handle })
    } finally {
      handle.close()
    }
  }
  const connection = await db.sql.reserve()
  try {
    return await work({
      dialect: 'postgres',
      client: postgresClient(connection),
    })
  } finally {
    connection.release()
  }
}

/**
 * Bring the database to the tables this build declares, from whatever version
 * it is at. All of it or nothing: when anything is refused, or would lose data
 * without a yes, the database stays as it was and the command fails with why.
 */
export async function runUpdateCommand(
  db: StandaloneDb,
  out: CommandOutput = stdout,
  options: { allowDestructive?: boolean } = {}
): Promise<void> {
  if (!db.declaredSchema) {
    throw new Error(
      'This build does not say which tables it needs. Build it again with this version of pikku.'
    )
  }
  const { aboutDatabase, updateFromDeclaredSchema } =
    await import('@pikku/kysely/update')
  const result = await withUpdateDatabase(db, (database) =>
    updateFromDeclaredSchema(
      database,
      db.declaredSchema as DeclaredSchema,
      db.migrationsDir,
      options
    )
  )
  for (const note of result.notes) out.write(`note     ${aboutDatabase(note)}`)
  if (result.refusals.length > 0) {
    throw new Error(
      [
        'The database was not changed:',
        ...result.refusals.map((refusal) => `  ${aboutDatabase(refusal)}`),
      ].join('\n')
    )
  }
  if (result.destructive.length > 0) {
    throw new Error(
      [
        'The database was not changed, because this version removes data:',
        ...result.destructive.map(({ what }) => `  ${what}`),
        'Back the database up, then run again with --allow-destructive.',
      ].join('\n')
    )
  }
  for (const { file } of result.written) out.write(`applied  ${file}`)
  out.write(
    result.written.length === 0
      ? 'Already up to date.'
      : `Applied ${result.written.length} change(s).`
  )
}

export async function runDbCommand(
  action: 'migrate' | 'status',
  db: StandaloneDb,
  out: CommandOutput = stdout,
  options: { allowDestructive?: boolean } = {}
): Promise<void> {
  const { migrate, pendingMigrations, pendingDestructive } =
    await import('@pikku/migrator-sql')
  const { executor, close, beforeMigration } = await executorFor(db)

  try {
    if (action === 'migrate') {
      const { applied, skipped } = await migrate(executor, db.migrationsDir, {
        allowDestructive: options.allowDestructive,
        beforeMigration,
      })
      for (const name of applied) out.write(`applied  ${name}`)
      out.write(
        applied.length === 0
          ? `Already up to date (${skipped.length} applied previously).`
          : `Applied ${applied.length} migration(s).`
      )
      return
    }

    await executor.ensureTrackingTable()
    const applied = await executor.getApplied()
    const pending = pendingMigrations(db.migrationsDir, applied)

    for (const row of applied) {
      out.write(`applied  ${row.name}  ${row.applied_at}`)
    }
    const destructive = new Map(
      pendingDestructive(db.migrationsDir, applied).map((m) => [
        m.name,
        m.reasons.join('; '),
      ])
    )
    for (const name of pending) {
      out.write(
        destructive.has(name)
          ? `pending  ${name}  DESTRUCTIVE: ${destructive.get(name)}`
          : `pending  ${name}`
      )
    }
    out.write(`${applied.length} applied, ${pending.length} pending.`)
  } finally {
    close()
  }
}

/**
 * Copy the SQLite database somewhere else, while the app may be running.
 *
 * `VACUUM INTO` rather than copying the file: a plain copy taken while another
 * process is mid-write captures a torn page and a write-ahead log it has no
 * copy of, which restores as a corrupt database and only says so later.
 */
export async function runBackupCommand(
  destination: string,
  db: StandaloneSqliteDb,
  out: CommandOutput = stdout
): Promise<void> {
  const { loadSqliteRuntime } = await import('@pikku/migrator-sql/sqlite')
  const runtime = await loadSqliteRuntime()
  const handle = runtime.open(db.databaseFile, { extensions: db.extensions })
  try {
    handle.exec(`VACUUM INTO '${destination.replace(/'/g, "''")}'`)
    out.write(`Copied ${db.databaseFile} to ${destination}.`)
  } finally {
    handle.close()
  }
}

/**
 * Run whatever the argv asked for, and say whether the caller should serve.
 *
 * The database is passed already open, because the entry has to open it the one
 * way the app does — a command that resolved its own connection could migrate a
 * different database than the next `serve` reads.
 */
export async function runStandaloneCommand(
  command: StandaloneCommand,
  db: StandaloneDb | undefined,
  out: CommandOutput = stdout
): Promise<'serve' | 'done'> {
  if (command.kind === 'serve') return 'serve'
  if (command.kind === 'exit') process.exit(command.code)

  if (!db) {
    throw new Error('This build opens no database.')
  }

  if (command.kind === 'db') {
    const { action, allowDestructive } = command
    if (action === 'update')
      await runUpdateCommand(db, out, { allowDestructive })
    else await runDbCommand(action, db, out, { allowDestructive })
    return 'done'
  }

  if (db.engine !== 'sqlite') {
    throw new Error('backup is only available on a SQLite build.')
  }
  await runBackupCommand(command.destination, db, out)
  return 'done'
}
