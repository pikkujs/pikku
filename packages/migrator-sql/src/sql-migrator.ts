import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { assertSnakeCaseIdentifiers } from './migration-identifiers.js'

/**
 * The migrator's own bookkeeping table, which belongs to no dialect and to no
 * project's schema.
 *
 * Every introspector hides it for that reason. Leaving it visible on one
 * dialect and not the other is not cosmetic: a schema source exported from a
 * database that has been migrated would publish `sql_migrations` as one of its
 * own tables, and the consumer — which also has it — would then read the source
 * as partially covered and emit column deltas instead of the source's own SQL,
 * silently dropping its primary keys, indexes and constraints.
 */
export const MIGRATION_TRACKING_TABLE = 'sql_migrations'

export class MigrationDriftError extends Error {
  constructor(
    public readonly file: string,
    public readonly recordedHash: string,
    public readonly currentHash: string | null,
    public readonly appliedAt: string,
    migrationsDir: string
  ) {
    const onDisk =
      currentHash === null
        ? 'file missing on disk'
        : `sha256:${currentHash.slice(0, 8)}…`
    super(
      `[PKU-DB-DRIFT] ${migrationsDir}/${file}\n\n` +
        `Migration content has changed since it was applied.\n` +
        `  recorded:  sha256:${recordedHash.slice(0, 8)}…  applied ${appliedAt}\n` +
        `  on disk:   ${onDisk}\n\n` +
        `If this edit was intentional, write a new forward migration to revert the change.\n` +
        `Production migrations are immutable.`
    )
    this.name = 'MigrationDriftError'
  }
}

/**
 * A migration the database refused, named by the file it came from — the
 * driver's own error says what was wrong but not where.
 */
export class MigrationFailedError extends Error {
  constructor(
    public readonly file: string,
    migrationsDir: string,
    cause: unknown,
    public readonly applied: string[] = []
  ) {
    super(
      `[PKU-DB-MIGRATE] ${migrationsDir}/${file}\n\n` +
        (cause instanceof Error ? cause.message : String(cause)) +
        (applied.length > 0
          ? `\n\nApplied before it failed: ${applied.join(', ')}.`
          : `\n\nNothing was applied in this run.`),
      { cause }
    )
    this.name = 'MigrationFailedError'
  }
}

/**
 * The line `db generate` writes on a migration that rewrites or removes data,
 * followed by what it does.
 */
export const DESTRUCTIVE_MIGRATION_MARKER = '-- pikku:destructive '

/**
 * What the gate recognises: the marker as written above, and the looser forms a
 * person typing it by hand produces: indented, any case, no space after `--`,
 * and no reason at all. A person can write it on any migration that deserves
 * the same stop.
 */
const DESTRUCTIVE_LINE =
  /^[ \t]*--[ \t]*pikku:destructive(?![\w-])[ \t]*(.*?)[ \t]*$/gim

/**
 * What each destructive marker line in `sql` says, in order. A bare marker
 * yields an empty string, so it still counts.
 */
export function destructiveReasons(sql: string): string[] {
  return [...sql.matchAll(DESTRUCTIVE_LINE)].map((m) => m[1]!)
}

export interface DestructiveMigration {
  name: string
  reasons: string[]
}

/**
 * A migration marked destructive that a run was not told it may apply. Raised
 * before anything runs, so a pending list is applied whole or not at all.
 */
export class MigrationDestructiveError extends Error {
  constructor(
    public readonly migrations: DestructiveMigration[],
    migrationsDir: string
  ) {
    super(
      `[PKU-DB-DESTRUCTIVE] ${migrationsDir}\n\n` +
        `These pending migrations are marked destructive, and nothing was applied:\n` +
        migrations
          .map((m) => `  ${m.name}: ${m.reasons.join('; ') || 'destructive'}`)
          .join('\n') +
        `\n\nRead them, back up the database, and run again allowing destructive migrations.`
    )
    this.name = 'MigrationDestructiveError'
  }
}

export interface MigrateOptions {
  /**
   * Apply migrations marked `-- pikku:destructive`. Off unless a caller says so:
   * a migration that rewrites a table's rows is the one worth stopping on.
   */
  allowDestructive?: boolean
  /**
   * Called with each pending migration's name and SQL just before it runs, after
   * the ones ahead of it have, and refusing it by throwing. Where a migration's
   * own preconditions are checked against the database as it is by then.
   */
  beforeMigration?: (name: string, sql: string) => Promise<void>
}

export interface MigrateResult {
  applied: string[]
  skipped: string[]
}

export interface AppliedMigration {
  name: string
  hash: string
  applied_at: string
}

/**
 * Provider-agnostic migration executor. Implement this for each DB dialect.
 * Each method maps to a single DB operation; all file I/O and hashing lives
 * in the shared `migrate()` function above.
 */
export interface MigrationExecutor {
  ensureTrackingTable(): Promise<void>
  getApplied(): Promise<AppliedMigration[]>
  runMigration(sql: string, name: string, hash: string): Promise<void>
  /**
   * Record a migration as applied without running its SQL.
   *
   * For a database that already contains what the migration describes, because
   * something created those tables before anyone wrote them down. Only ever
   * called once the caller has confirmed that is actually true — recording a
   * migration whose tables are absent leaves a database permanently behind with
   * no pending migration to reveal it.
   */
  recordMigration(name: string, hash: string): Promise<void>
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Apply pending migrations from `migrationsDir/*.sql` using the supplied
 * executor. Hashes raw file bytes on apply; subsequent runs re-hash and bail
 * with `MigrationDriftError` if any applied file has changed on disk.
 */
/**
 * The migrations on disk, or none.
 *
 * A project that has never generated a migration has no directory to read, and
 * that is the ordinary first-run state rather than a failure — it is precisely
 * the project `db generate` exists to serve.
 *
 * Dotfiles are not migrations: a tarball packed on macOS carries a binary
 * AppleDouble `._<name>.sql` beside every file (knowledge:
 * a-dotfile-is-never-a-migration).
 */
const migrationFiles = (migrationsDir: string): string[] =>
  existsSync(migrationsDir)
    ? readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql') && !f.startsWith('.'))
        .sort()
    : []

/**
 * Re-hash every applied migration and bail if one has changed on disk.
 *
 * Applies to baselining as much as to migrating: recording a file as applied
 * only means anything if the file is still the one that was applied.
 */
function assertNoDrift(
  applied: AppliedMigration[],
  migrationsDir: string
): void {
  for (const row of applied) {
    // `db update` records what it applied under a name without `.sql`: the SQL
    // is in the database, and there is no file to have changed.
    if (!row.name.endsWith('.sql')) continue
    let currentHash: string | null = null
    try {
      currentHash = sha256(readFileSync(join(migrationsDir, row.name)))
    } catch {
      currentHash = null
    }
    if (currentHash !== row.hash) {
      throw new MigrationDriftError(
        row.name,
        row.hash,
        currentHash,
        row.applied_at,
        migrationsDir
      )
    }
  }
}

/**
 * Every migration on disk, read once.
 *
 * The identifier check reads all of them and not just the pending ones, so that
 * whether a migration is rejected depends on the files alone. A camelCase
 * column that had already been applied somewhere would otherwise pass on that
 * machine and fail on a fresh checkout, which is the opposite of deterministic.
 */
const readMigrations = (
  migrationsDir: string
): Array<{ name: string; sql: string }> =>
  migrationFiles(migrationsDir).map((name) => ({
    name,
    sql: readFileSync(join(migrationsDir, name), 'utf8'),
  }))

export async function migrate(
  executor: MigrationExecutor,
  migrationsDir: string,
  options: MigrateOptions = {}
): Promise<MigrateResult> {
  assertSnakeCaseIdentifiers(readMigrations(migrationsDir))
  await executor.ensureTrackingTable()
  const applied = await executor.getApplied()
  assertNoDrift(applied, migrationsDir)
  const appliedNames = new Set(applied.map((r) => r.name))

  if (!options.allowDestructive) {
    const destructive = pendingDestructive(migrationsDir, applied)
    if (destructive.length > 0) {
      throw new MigrationDestructiveError(destructive, migrationsDir)
    }
  }

  const result: MigrateResult = { applied: [], skipped: [] }

  for (const name of migrationFiles(migrationsDir)) {
    if (appliedNames.has(name)) {
      result.skipped.push(name)
      continue
    }
    const raw = readFileSync(join(migrationsDir, name))
    const hash = sha256(raw)
    try {
      await options.beforeMigration?.(name, raw.toString('utf8'))
      await executor.runMigration(raw.toString('utf8'), name, hash)
    } catch (error) {
      throw new MigrationFailedError(name, migrationsDir, error, result.applied)
    }
    result.applied.push(name)
  }

  return result
}

/**
 * Record every pending migration as applied, without running any of it.
 *
 * The escape hatch for a database that already has the tables a migration
 * creates — the shape you get when a runtime bootstrapped its own schema at
 * boot and the migration writing it down was authored afterwards. Running that
 * migration would fail on every existing deployment; skipping it forever would
 * leave the history lying. Recording it says what is true.
 *
 * Deliberately unconditional here. Whether the database really does match is a
 * question about schemas, not migration files, so the caller answers it first
 * and this only runs once it has.
 */
/**
 * The migrations on disk that the database has not recorded.
 *
 * Deliberately not derived by the caller: "pending" has to mean the same set
 * `migrate` is about to apply, and that is filename order over `*.sql` minus
 * what is recorded — not whatever a directory listing happens to return.
 */
export function pendingMigrations(
  migrationsDir: string,
  applied: AppliedMigration[]
): string[] {
  const appliedNames = new Set(applied.map((row) => row.name))
  return migrationFiles(migrationsDir).filter((name) => !appliedNames.has(name))
}

/** The pending migrations that carry a `-- pikku:destructive` line, and what they say. */
export function pendingDestructive(
  migrationsDir: string,
  applied: AppliedMigration[]
): DestructiveMigration[] {
  return pendingMigrations(migrationsDir, applied).flatMap((name) => {
    const reasons = destructiveReasons(
      readFileSync(join(migrationsDir, name), 'utf8')
    )
    return reasons.length > 0 ? [{ name, reasons }] : []
  })
}

export async function baselineMigrations(
  executor: MigrationExecutor,
  migrationsDir: string
): Promise<string[]> {
  await executor.ensureTrackingTable()
  const applied = await executor.getApplied()
  assertNoDrift(applied, migrationsDir)

  const appliedNames = new Set(applied.map((r) => r.name))
  const recorded: string[] = []
  for (const name of migrationFiles(migrationsDir)) {
    if (appliedNames.has(name)) continue
    await executor.recordMigration(
      name,
      sha256(readFileSync(join(migrationsDir, name)))
    )
    recorded.push(name)
  }
  return recorded
}
