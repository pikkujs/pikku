/**
 * End-to-end verifier for the schema-source registry, on either dialect.
 *
 * Every source `pikku db generate` knows about is present and real: Better Auth
 * configured with plugins that add tables *and* columns, the `@pikku/kysely`
 * runtime declaration, and an addon that declares a table in `db/tables.ts` and
 * publishes the declaration with `pikku db export`. Nothing is stubbed — the CLI binary runs against a real
 * database, and the assertions read the migrations it wrote and the database it
 * migrated.
 *
 * A second addon is wired with `wireRemoteAddon`, and it must contribute
 * nothing. Its declaration is on disk and is as complete as the local addon's, so
 * the only thing standing between its table and this project's migrations is
 * the declaration — which is exactly the claim worth running the whole pipeline
 * to make. The unit tests pass `remote: true` in by hand; only here does it come
 * from `wireRemoteAddon` in source, through the inspector, to the registry.
 *
 * `node run.mjs` uses sqlite. `node run.mjs --mysql` uses the server at
 * `MYSQL_URL`, which has no embedded engine and so is the one dialect whose
 * scratch work — generate, check, export — creates and drops databases on that
 * server. `node run.mjs --postgres` uses the server at
 * `DATABASE_URL`, which is worth running separately rather than trusting sqlite
 * to stand in: the auth config asks for uuid keys, which postgres honours and
 * sqlite cannot, so only there does the scope tables' foreign key to `user.id`
 * have a type it must actually agree with — and only there was it silently
 * rejected for as long as it was.
 *
 * The sequence:
 *   1.  addons: pikku all + pikku db export    → publishes the declaration as JSON
 *   2.  link node_modules/<addon> → ./addon    (what a yarn workspace makes)
 *   3.  app:   pikku all                       → records both addon declarations
 *   4.  app:   pikku db generate               → one migration per source, ordered; the
 *                                                addon's tables join the app's declaration
 *   5.  assert the auth migration carries the plugin tables and columns
 *   6.  assert the runtime migration carries the tables that need `user.id`
 *   7.  assert the addon's table is created from its declaration
 *   8.  assert the remote addon got no migration at all
 *   9.  app:   pikku db migrate                → applies all three
 *   10. app:   pikku db check                  → clean, and the remote table is absent
 *   11. app:   pikku db generate               → idempotent, writes nothing
 *   12. app:   tsc + runtime                   → addon reads its table, boot does no DDL
 *   13. app:   pikku db baseline               → adopts a database that already has it
 *   14. app:   pikku db baseline               → refuses one that is actually behind
 *   15. app:   pikku db generate               → reads an unbuilt in-repo addon from source;
 *                                                refuses a mispackaged installed addon; an addon that
 *                                                grows, drops, mis-prefixes or ships the old shape
 *   16. app:   db/tables.ts                    → a generated table beside a declareOnly
 *                                                one Better Auth owns; the old shape refused
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import postgres from 'postgres'
import mysql from 'mysql2/promise'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')
const addonDir = join(here, 'addon')
const remoteAddonDir = join(here, 'remote-addon')

const PIKKU = join(repoRoot, 'packages/cli/dist/bin/pikku.js')
const TSC = join(repoRoot, 'node_modules/.bin/tsc')
const TSX = join(repoRoot, 'node_modules/.bin/tsx')
const ADDON_PKG = '@pikku/verifier-db-addon'
const REMOTE_ADDON_PKG = '@pikku/verifier-db-remote-addon'
/** The table the remote addon ships, which belongs to the host's database. */
const REMOTE_TABLE = 'notes_note'

/** The table both migrators record applied migrations in. */
const TRACKING_TABLE = 'sql_migrations'

const usePostgres = process.argv.includes('--postgres')
const useMysql = process.argv.includes('--mysql')
const postgresUrl = process.env.DATABASE_URL
const mysqlUrl = process.env.MYSQL_URL
if (usePostgres && !postgresUrl) {
  console.error('✗ --postgres needs DATABASE_URL to point at a postgres server')
  process.exit(1)
}
if (useMysql && !mysqlUrl) {
  console.error('✗ --mysql needs MYSQL_URL to point at a MySQL server')
  process.exit(1)
}

const dialect = useMysql ? 'mysql' : usePostgres ? 'postgres' : 'sqlite'

/** An identifier as this dialect's DDL quotes it. */
const q = (name) => (useMysql ? `\`${name}\`` : `"${name}"`)
const MIGRATIONS_DIR = join(here, 'db', dialect)
const SQLITE_FILE = join(here, '.pikku-runtime', 'dev.db')

/**
 * The environment the CLI and the runtime both read to pick a dialect, so the
 * two passes differ in the database and nothing else.
 */
const env = {
  ...process.env,
  PIKKU_VERIFIER_POSTGRES_URL: usePostgres ? postgresUrl : undefined,
  PIKKU_VERIFIER_MYSQL_URL: useMysql ? mysqlUrl : undefined,
}

let failures = 0

const check = (ok, message) => {
  console.log(`  ${ok ? '✓' : '✗'} ${message}`)
  if (!ok) failures++
  return ok
}

const contains = (haystack, needle, label) =>
  check(haystack.includes(needle), `${label}: ${needle}`)

function run(label, file, args, cwd = here) {
  console.log(`\n▶ ${label}`)
  execFileSync(file, args, { cwd, stdio: 'inherit', env })
}

/** Run a command that must succeed, and hand back everything it printed. */
function captureAll(label, file, args, cwd = here) {
  console.log(`\n▶ ${label}`)
  const result = spawnSync(file, args, { cwd, encoding: 'utf8', env })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  process.stdout.write(output)
  if (result.status !== 0) {
    throw new Error(`${label} exited ${result.status ?? result.signal}`)
  }
  return output
}

function capture(label, file, args, cwd = here) {
  console.log(`\n▶ ${label}`)
  const output = execFileSync(file, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  })
  process.stdout.write(output)
  return output
}

/**
 * Run a command that is supposed to fail, and hand back why.
 *
 * A refusal is behaviour under test here, not an accident, so it has to be
 * observed rather than thrown.
 */
function expectFailure(label, args, cwd = here) {
  console.log(`\n▶ ${label}`)
  try {
    const output = execFileSync('node', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    })
    process.stdout.write(output)
    return { status: 0, output }
  } catch (error) {
    console.log(`  (exited ${error.status})`)
    return { status: error.status ?? 1 }
  }
}

/**
 * What the verifier needs from the database itself, either dialect: put it back
 * to empty, read or clear the migrator's own tracking table, and ask whether a
 * table is there.
 */
const store = useMysql
  ? (() => {
      const connect = () =>
        mysql.createConnection({ uri: mysqlUrl, multipleStatements: true })
      const one = async (sql) => {
        const conn = await connect()
        try {
          const [rows] = await conn.query(sql)
          return rows
        } finally {
          await conn.end()
        }
      }
      return {
        reset: async () => {
          const conn = await connect()
          try {
            await conn.query('SET FOREIGN_KEY_CHECKS = 0')
            const [tables] = await conn.query(
              'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()'
            )
            for (const { name } of tables) {
              await conn.query(`DROP TABLE IF EXISTS \`${name}\``)
            }
          } finally {
            await conn.end()
          }
        },
        clearHistory: async () => {
          await one(`DELETE FROM ${TRACKING_TABLE}`)
        },
        exec: async (statement) => {
          await one(statement)
        },
        /** The statement's error message, or undefined when the engine accepted it. */
        tryExec: async (statement) => {
          try {
            await one(statement)
          } catch (error) {
            return String(error.message)
          }
        },
        checkNames: async () => {
          const rows = await one(
            `SELECT constraint_name AS name FROM information_schema.table_constraints
             WHERE constraint_schema = DATABASE() AND constraint_type = 'CHECK' ORDER BY 1`
          )
          return rows.map((r) => r.name)
        },
        appliedCount: async () => {
          if (!(await store.hasTable(TRACKING_TABLE))) return 0
          const [row] = await one(`SELECT COUNT(*) AS n FROM ${TRACKING_TABLE}`)
          return Number(row.n)
        },
        hasTable: async (table) => {
          const [row] = await one(
            `SELECT COUNT(*) AS n FROM information_schema.tables
             WHERE table_schema = DATABASE() AND table_name = '${table}'`
          )
          return Number(row.n) > 0
        },
        rows: async (statement) => await one(statement),
        close: async () => {},
      }
    })()
  : usePostgres
    ? (() => {
        const sql = postgres(postgresUrl, { max: 1 })
        return {
          reset: async () => {
            await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE')
            await sql.unsafe('CREATE SCHEMA public')
          },
          clearHistory: async () => {
            await sql.unsafe(`DELETE FROM ${TRACKING_TABLE}`)
          },
          exec: async (statement) => {
            await sql.unsafe(statement)
          },
          tryExec: async (statement) => {
            try {
              await sql.unsafe(statement)
            } catch (error) {
              return String(error.message)
            }
          },
          checkNames: async () => {
            const rows = await sql.unsafe(
              `SELECT conname AS name FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
               WHERE n.nspname = 'public' AND contype = 'c' ORDER BY 1`
            )
            return rows.map((r) => r.name)
          },
          appliedCount: async () => {
            const [row] = await sql.unsafe(
              `SELECT count(*)::int AS n FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = '${TRACKING_TABLE}'`
            )
            if (row.n === 0) return 0
            const [applied] = await sql.unsafe(
              `SELECT count(*)::int AS n FROM ${TRACKING_TABLE}`
            )
            return applied.n
          },
          hasTable: async (table) => {
            const [row] = await sql.unsafe(
              `SELECT count(*)::int AS n FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = '${table}'`
            )
            return row.n > 0
          },
          rows: async (statement) => [...(await sql.unsafe(statement))],
          close: async () => await sql.end(),
        }
      })()
    : {
        reset: async () => {
          rmSync(join(here, '.pikku-runtime'), { recursive: true, force: true })
        },
        clearHistory: async () => {
          const db = new DatabaseSync(SQLITE_FILE)
          db.exec(`DELETE FROM ${TRACKING_TABLE}`)
          db.close()
        },
        appliedCount: async () => {
          if (!existsSync(SQLITE_FILE)) return 0
          const db = new DatabaseSync(SQLITE_FILE)
          try {
            const { n } = db
              .prepare(
                `SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?`
              )
              .get(TRACKING_TABLE)
            if (n === 0) return 0
            return db
              .prepare(`SELECT count(*) AS n FROM ${TRACKING_TABLE}`)
              .get().n
          } finally {
            db.close()
          }
        },
        rows: async (statement) => {
          const db = new DatabaseSync(SQLITE_FILE)
          try {
            return db.prepare(statement).all()
          } finally {
            db.close()
          }
        },
        exec: async (statement) => {
          const db = new DatabaseSync(SQLITE_FILE)
          try {
            db.exec(statement)
          } finally {
            db.close()
          }
        },
        tryExec: async (statement) => {
          const db = new DatabaseSync(SQLITE_FILE)
          try {
            db.exec(statement)
          } catch (error) {
            return String(error.message)
          } finally {
            db.close()
          }
        },
        hasTable: async (table) => {
          if (!existsSync(SQLITE_FILE)) return false
          const db = new DatabaseSync(SQLITE_FILE)
          try {
            const { n } = db
              .prepare(
                `SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?`
              )
              .get(table)
            return n > 0
          } finally {
            db.close()
          }
        },
        close: async () => {},
      }

console.log(`\n══ db-schema verifier (${dialect}) ══`)

for (const other of ['sqlite', 'postgres', 'mysql']) {
  rmSync(join(here, 'db', other), { recursive: true, force: true })
}
rmSync(join(here, '.pikku'), { recursive: true, force: true })
// Step 16 writes the declaration; every step before it runs without one.
const TABLES_TS = join(here, 'db', 'tables.ts')
rmSync(TABLES_TS, { force: true })
// A db/annotations.ts left by an older CLI now stops every db command, and the
// sidecar is written from the declaration, so neither survives a run.
rmSync(join(here, 'db', 'annotations.ts'), { force: true })
rmSync(join(here, 'db', 'annotations.gen.json'), { force: true })
rmSync(join(addonDir, '.pikku'), { recursive: true, force: true })
rmSync(join(remoteAddonDir, '.pikku'), { recursive: true, force: true })
// Generated, but outside `.pikku` — and left behind, the next run inspects a
// project whose auth wiring already exists, which is not the run CI does. The
// two answers differed once (`kysely` required on the second run, unused on the
// first); the verifier only sees that if it starts where a checkout starts.
rmSync(join(here, 'src', 'scaffold'), { recursive: true, force: true })
await store.reset()

// 1. Both addons publish what they need. Neither creates it.
run('addon: pikku all', 'node', [PIKKU, 'all'], addonDir)
// `pikku all` publishes the artifact by itself. A consumer reads an absent one
// as a package that cannot say whether it ships tables, so an addon must never
// depend on the author remembering a second command for the file to exist.
check(
  existsSync(join(addonDir, '.pikku', 'addon', 'db', 'pikku-db-meta.gen.json')),
  'pikku all published the schema artifact on its own'
)
run('addon: pikku db export', 'node', [PIKKU, 'db', 'export'], addonDir)
run('remote addon: pikku all', 'node', [PIKKU, 'all'], remoteAddonDir)
run(
  'remote addon: pikku db export',
  'node',
  [PIKKU, 'db', 'export'],
  remoteAddonDir
)

// The remote addon's consumers get its contract as a types-only SDK, which
// `pikku all` cut beside package.json at its version. Its remote function is
// zod-typed (PKU922 refuses a generic one), so the SDK can carry it without a
// single import into the addon's src/.
console.log('\n▶ assert: the remote addon’s SDK is types only')
const sdkTarball = join(
  remoteAddonDir,
  'pikku-verifier-db-remote-addon-0.1.0.sdk.tgz'
)
check(
  existsSync(sdkTarball),
  'pikku all packed <scope>-<name>-<version>.sdk.tgz on its own'
)
const sdkEntries = execFileSync('tar', ['tzf', sdkTarball], {
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean)
  .sort()
check(
  sdkEntries.join(',') ===
    [
      'agent/pikku-agent-map.gen.d.ts',
      'function/pikku-functions-meta.gen.json',
      'manifest.json',
      'rpc/pikku-rpc-wirings-map.remote.gen.d.ts',
      'workflow/pikku-workflow-map.gen.d.ts',
    ].join(','),
  `the SDK holds exactly the five spec files (${sdkEntries.join(', ')})`
)
const sdkDir = join(remoteAddonDir, '.pikku', 'sdk')
const sdkManifest = JSON.parse(
  readFileSync(join(sdkDir, 'manifest.json'), 'utf8')
)
check(
  sdkManifest.name === REMOTE_ADDON_PKG &&
    sdkManifest.version === '0.1.0' &&
    typeof sdkManifest.pikkuCore === 'string' &&
    /^[0-9a-f]{64}$/.test(sdkManifest.contractHash),
  'manifest.json carries name, version, pikkuCore and contractHash'
)
const sdkMeta = JSON.parse(
  readFileSync(
    join(sdkDir, 'function', 'pikku-functions-meta.gen.json'),
    'utf8'
  )
)
check(
  Object.keys(sdkMeta).join(',') === 'listNotes@v1,listNotes@v2' &&
    Object.values(sdkMeta).every((m) =>
      /^[0-9a-f]{16}$/.test(m.contractHash ?? '')
    ),
  `the SDK meta lists both versions of the remote function with their contract hashes (${Object.keys(sdkMeta).join(', ')})`
)
check(
  Object.values(sdkMeta).every(
    (m) => m.versions?.join(',') === '1,2' && m.latestVersion === 2
  ),
  'each SDK entry carries the versions the SDK can call and the latest of them'
)
const sdkRpcMap = readFileSync(
  join(sdkDir, 'rpc', 'pikku-rpc-wirings-map.remote.gen.d.ts'),
  'utf8'
)
const sdkImports = [...sdkRpcMap.matchAll(/from '([^']+)'/g)].map((m) => m[1])
check(
  sdkImports.every((s) => s.startsWith('../') || s.startsWith('@pikku/core/')),
  `the remote map imports only its siblings and @pikku/core (${sdkImports.join(', ')})`
)
contains(
  sdkRpcMap,
  "readonly 'listNotes': RPCHandler<null, ListNotesOutput>",
  'the remote map types the zod contract'
)
contains(
  sdkRpcMap,
  "readonly 'listNotes@v1': RPCHandler<null, ListNotesV1Output>",
  'the remote map keeps v1 callable by its own id'
)
contains(
  sdkRpcMap,
  "readonly 'listNotes@v2': RPCHandler<null, ListNotesOutput>",
  'the remote map names the latest version explicitly too'
)
check(
  !/CountNotes|countNotes/.test(
    [...sdkEntries].map((e) => readFileSync(join(sdkDir, e), 'utf8')).join('\n')
  ),
  'the internal countNotes and its CountNotesOutput type are nowhere in the SDK'
)

// The same contract packs to the same bytes, so a registry can tell a re-run
// from a changed SDK by its integrity alone.
const firstPack = readFileSync(sdkTarball)
run('remote addon: pikku all (again)', 'node', [PIKKU, 'all'], remoteAddonDir)
check(
  readFileSync(sdkTarball).equals(firstPack),
  'a second pikku all packs the same SDK bytes'
)

// No SDK step decides whether the version moved: `pikku versions check` does,
// and it covers `remote: true` functions. A manifest that recorded another
// output for the published listNotes@v2 is a contract change without a bump.
const versionsFile = join(remoteAddonDir, 'versions.pikku.json')
try {
  run(
    'remote addon: pikku versions init',
    'node',
    [PIKKU, 'versions', 'init'],
    remoteAddonDir
  )
  // `init` writes an empty manifest; `update` records the current contracts.
  run(
    'remote addon: pikku versions update',
    'node',
    [PIKKU, 'versions', 'update'],
    remoteAddonDir
  )
  run(
    'remote addon: pikku versions check',
    'node',
    [PIKKU, 'versions', 'check'],
    remoteAddonDir
  )
  const versions = JSON.parse(readFileSync(versionsFile, 'utf8'))
  check(
    versions.contracts.listNotes?.versions?.['2'] !== undefined,
    'versions init records the remote listNotes@v2 contract'
  )
  versions.contracts.listNotes.versions['2'].outputHash = '00000000'
  writeFileSync(versionsFile, JSON.stringify(versions, null, 2))
  const drifted = expectFailure(
    'remote addon: pikku versions check (listNotes changed without a bump)',
    [PIKKU, 'versions', 'check'],
    remoteAddonDir
  )
  check(
    drifted.status !== 0,
    'pikku versions check refuses a remote contract change without a version bump'
  )
} finally {
  rmSync(versionsFile, { force: true })
}

console.log('\n▶ assert: the published artifact is the addon’s declaration')
// An addon roots its whole generated tree under `.pikku/addon`, so that every
// leaf it authors is reached as `#pikku/addon/<leaf>` and cannot be shadowed by
// the host application's flat one.
const artifactPath = join(
  addonDir,
  '.pikku',
  'addon',
  'db',
  'pikku-db-meta.gen.json'
)
check(existsSync(artifactPath), 'pikku db export wrote .pikku/addon/db')
const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'))
check(
  Object.keys(artifact).join(',') === 'labelsLabel',
  `the artifact is the declaration, not SQL per dialect (${Object.keys(artifact).join(',') || 'none'})`
)
check(
  Object.keys(artifact.labelsLabel?.columns ?? {}).join(',') ===
    'id,name,color,owner,weight',
  'the artifact carries the declared columns of `labels_label`'
)
check(
  artifact.labelsLabel.columns.name.unique === true &&
    artifact.labelsLabel.columns.owner.security === 'pii',
  'and their constraints and annotations'
)

// The remote addon's artifact has to be just as complete, or the fact that no
// migration comes out of it later proves nothing — an addon with nothing to
// contribute is skipped for the wrong reason.
const remoteArtifactPath = join(
  remoteAddonDir,
  '.pikku',
  'addon',
  'db',
  'pikku-db-meta.gen.json'
)
check(
  existsSync(remoteArtifactPath),
  'the remote addon published a declaration too — its table is real, and not this project’s'
)
const remoteExported = JSON.parse(readFileSync(remoteArtifactPath, 'utf8'))
check(
  Object.keys(remoteExported.notesNote?.columns ?? {}).join(',') === 'id,body',
  `the artifact carries the declared columns of \`${REMOTE_TABLE}\``
)

// 2. The symlink `yarn install` would make for a workspace member, so that
//    `wireAddon({ package })` and `require.resolve` both find the addon by name.
const linkPath = join(here, 'node_modules', ...ADDON_PKG.split('/'))
rmSync(linkPath, { recursive: true, force: true })
mkdirSync(dirname(linkPath), { recursive: true })
symlinkSync(relative(dirname(linkPath), addonDir), linkPath, 'dir')
console.log(`\n▶ linked node_modules/${ADDON_PKG} → ./addon`)

// The remote addon is not linked here: `wireRemoteAddon` requires the package
// to be a devDependency (it ships types only, its handlers run on the host), and
// `pikku all` fails the project if it is not — so it is declared in
// package.json as a workspace and the install links it, which is also the only
// way that rule gets exercised. A `file:` specifier will not do: bun copies one
// into the store, so the artifact `pikku db export` writes here never reaches
// the copy the consumer resolves.
check(
  existsSync(
    createRequire(join(here, 'package.json')).resolve(
      `${REMOTE_ADDON_PKG}/.pikku/db/pikku-db-meta.gen.json`
    )
  ),
  'the remote addon resolves by package name, so nothing is hidden from db generate'
)

// 3-4. The consumer discovers the addon because it is wired, then writes one
//      migration per source.
const firstBuild = captureAll('app: pikku all', 'node', [PIKKU, 'all'])
// The addon is granted BETTER_AUTH_SECRET (labels.functions.ts), which only
// auth-secrets.gen.ts declares — a file this clean build writes after its
// first inspection. That inspection must still count the secret as declared.
check(
  !firstBuild.includes('PKU124'),
  'a clean build does not report the addon grant of BETTER_AUTH_SECRET as targeting nothing (PKU124)'
)
const generated = capture('app: pikku db generate', 'node', [
  PIKKU,
  'db',
  'generate',
])

console.log('\n▶ assert: one migration per source, in dependency order')
const files = readdirSync(MIGRATIONS_DIR).sort()
check(files.length === 3, `three migrations written (${files.join(', ')})`)
const [authFile, runtimeFile, addonFile] = files
check(
  /auth/.test(authFile ?? ''),
  `auth is first, because everything else references user.id (${authFile})`
)
check(
  /runtime|pikku/.test(runtimeFile ?? ''),
  `runtime is second (${runtimeFile})`
)
check(
  /app-tables/.test(addonFile ?? ''),
  `the declared tables are last, the addon’s among them (${addonFile})`
)

const sqlOf = (file) => readFileSync(join(MIGRATIONS_DIR, file), 'utf8')

// 5. Plugins are the point. A generator that hardcodes the four core tables, or
//    that creates tables but never adds columns to them, fails right here.
console.log('\n▶ assert: the auth migration is what Better Auth materialized')
const authSql = sqlOf(authFile)
for (const table of ['user', 'session', 'account', 'verification']) {
  contains(authSql, q(table), 'core table')
}
for (const table of ['organization', 'member', 'invitation']) {
  contains(authSql, q(table), 'organization() table')
}
contains(authSql, q('two_factor'), 'twoFactor() table')
for (const column of [
  q('banned'),
  q('ban_reason'),
  q('ban_expires'),
  q('two_factor_enabled'),
]) {
  contains(authSql, column, 'plugin column on an existing table')
}
// `pikkuBan()` replaced better-auth's `admin()`, which is no longer wired anywhere.
// These are the columns it used to add. `user.role` is checked inside the user
// statement rather than across the file, because `organization()` legitimately
// puts a `role` on `member`.
const userStatement = new RegExp(
  `create table ${q('user')} \\([^;]*`,
  'i'
).exec(authSql)?.[0]
check(
  Boolean(userStatement) && !userStatement.includes(q('role')),
  'no admin() column on user: "role"'
)
check(
  !authSql.includes(q('impersonated_by')),
  'no admin() column on session: "impersonated_by"'
)
const userIdType = usePostgres ? 'uuid' : useMysql ? 'varchar\\(36\\)' : 'text'
check(
  new RegExp(
    `create table ${q('user')} \\(${q('id')} ${userIdType}[\\s,]`,
    'i'
  ).test(authSql),
  usePostgres
    ? 'postgres made user.id a uuid, as generateId: uuid asks'
    : useMysql
      ? 'mysql made user.id a varchar(36) — it has no uuid type to ask for'
      : 'sqlite made user.id text — it has no uuid type to ask for'
)

// 6. The cross-source assertion: these two exist only because the auth source
//    ran into the same scratch database first and satisfied `user.id`. The
//    column type has to have been taken from `user.id` too — on postgres a
//    `text` column referencing a `uuid` one is rejected outright, which is how
//    this went unnoticed for so long.
console.log('\n▶ assert: the runtime migration cleared its auth prerequisite')
const runtimeSql = sqlOf(runtimeFile)
for (const table of ['pikku_user_role', 'pikku_user_scope']) {
  contains(runtimeSql, table, 'requires user.id')
}
check(
  new RegExp(
    `${q('user_id')} ${userIdType} not null${useMysql ? '' : ` references ${q('user')}`}`,
    'i'
  ).test(runtimeSql),
  usePostgres
    ? 'user_id took its type from user.id (uuid), not the text it used to declare'
    : `user_id took its type from user.id (${useMysql ? 'varchar(36)' : 'text'})`
)
if (useMysql) {
  contains(
    runtimeSql,
    'foreign key (`user_id`) references `user` (`id`) on delete cascade',
    'MySQL discards an inline references, so the key to user.id is a table constraint'
  )
}
for (const table of [
  'workflow_runs',
  'agent_run',
  'secrets',
  'ai_gateway_model_assignments',
]) {
  contains(runtimeSql, table, 'runtime table')
}

// The other half of the gate: a schema whose owning service this project never
// reaches is not written into its migrations at all. Without this, scoping is
// unfalsifiable — everything would still be generated and still pass.
for (const table of [
  'channels',
  'ai_gateway_usage',
  'webhook_delivery',
  'credentials',
  'audit',
  'virtual_user_run',
]) {
  check(
    !new RegExp(`create table ${q(table)}`, 'i').test(runtimeSql),
    `${table} is absent — no service here owns it`
  )
}
check(
  !generated.includes('could not be recognised'),
  'no runtime schema was skipped for an unmet requirement'
)

// 7. The addon's table is rendered from its declaration, with the marker that
//    lets a later generate see it dropped, and nothing the declaration lacks.
console.log('\n▶ assert: the addon’s table is created from its declaration')
const addonSql = sqlOf(addonFile)
check(
  new RegExp(`create table ${q('labels_label')}`, 'i').test(addonSql),
  'the table, under the addon’s prefix'
)
contains(addonSql, '-- pikku:tables labels_label', 'the marker names it')
contains(addonSql, 'unique', 'and its unique name')

// 8. The remote addon is the same channel, the same artifact, and the opposite
//    answer. Three migrations above already says there is no fourth; this says
//    its table did not get folded into one of the three either.
console.log('\n▶ assert: the remote addon contributed nothing')
check(
  !files.some((file) => file.includes('remote')),
  'no migration was written for the remote addon'
)
check(
  !files.some((file) => sqlOf(file).includes(REMOTE_TABLE)),
  `no migration mentions \`${REMOTE_TABLE}\` — the host's table stayed the host's`
)
check(
  !generated.includes(REMOTE_ADDON_PKG),
  'db generate did not report the remote addon as a source at all'
)

// 9-10. Apply it all, then ask the database whether it agrees. On postgres this
//       is where a foreign key that only compiles is separated from one that the
//       server will actually accept.
run('app: pikku db migrate', 'node', [PIKKU, 'db', 'migrate'])
const checked = capture('app: pikku db check', 'node', [PIKKU, 'db', 'check'])
check(
  checked.includes('db check: the database matches its migrations'),
  'db check reports the database matches its migrations'
)
// The addon's column annotations travel with its declaration: into the sidecar,
// the generated types and the generated zod schema, as if the app had declared
// them itself.
const addonSidecar = JSON.parse(
  readFileSync(join(here, 'db', 'annotations.gen.json'), 'utf8')
)
check(
  addonSidecar.labels_label?.owner?.security === 'pii' &&
    addonSidecar.labels_label?.owner?.format === 'email' &&
    addonSidecar.labels_label?.weight?.min === 0 &&
    addonSidecar.labels_label?.weight?.max === 10,
  'the addon’s security, format and bounds reached the sidecar'
)
check(
  /owner: ColumnType<Pii</.test(
    readFileSync(join(here, '.pikku', 'db', 'schema.gen.ts'), 'utf8')
  ),
  'labels_label.owner is typed Pii<...> from the addon’s annotation'
)
check(
  /weight: z\.number\(\)\.int\(\)\.min\(0\)\.max\(10\)/.test(
    readFileSync(join(here, '.pikku', 'db', 'zod.gen.ts'), 'utf8')
  ),
  'and the generated zod schema carries the addon’s bounds'
)
check(
  !(await store.hasTable(REMOTE_TABLE)),
  `\`${REMOTE_TABLE}\` is not in this database — the remote addon reads it on another one`
)

// The same annotations must survive the two commands that regenerate them
// without generating a migration: `db codegen` and `db reset` each rebuild the
// sidecar and the Zod schema, so each must read the wired addon.
const addonOutputs = () => ({
  sidecar: JSON.parse(
    readFileSync(join(here, 'db', 'annotations.gen.json'), 'utf8')
  ),
  zod: readFileSync(join(here, '.pikku', 'db', 'zod.gen.ts'), 'utf8'),
})
const addonCarried = ({ sidecar, zod }) =>
  sidecar.labels_label?.owner?.security === 'pii' &&
  sidecar.labels_label?.weight?.max === 10 &&
  /weight: z\.number\(\)\.int\(\)\.min\(0\)\.max\(10\)/.test(zod)
for (const sub of ['codegen', 'reset']) {
  rmSync(join(here, 'db', 'annotations.gen.json'), { force: true })
  rmSync(join(here, '.pikku', 'db', 'zod.gen.ts'), { force: true })
  run(`app: pikku db ${sub}`, 'node', [PIKKU, 'db', sub])
  check(
    addonCarried(addonOutputs()),
    `db ${sub} writes the addon’s annotations into the sidecar and the Zod schema`
  )
}
check(
  await store.hasTable('labels_label'),
  'db reset recreated the addon’s table from its declaration'
)

// 10b. A tarball packed on macOS carries an AppleDouble `._<name>.sql` beside
//      every file. Extracted on Linux it is a real file that sorts before the
//      migrations, and it is binary: Bun's sqlite refuses it and fails the whole
//      migrate, node's reads it as empty and records a migration that is not one.
console.log('\n▶ migrate: an AppleDouble ._ file beside the migrations')
const appliedBefore = await store.appliedCount()
const appleDouble = join(MIGRATIONS_DIR, `._${authFile}`)
writeFileSync(
  appleDouble,
  Buffer.concat([
    Buffer.from([0x00, 0x05, 0x16, 0x07, 0x00, 0x02, 0x00, 0x00]),
    Buffer.from('Mac OS X        ', 'ascii'),
    Buffer.alloc(139),
  ])
)
const withAppleDouble = spawnSync('node', [PIKKU, 'db', 'migrate'], {
  cwd: here,
  encoding: 'utf8',
  env,
})
rmSync(appleDouble)
process.stdout.write(
  `${withAppleDouble.stdout ?? ''}${withAppleDouble.stderr ?? ''}`
)
check(
  withAppleDouble.status === 0,
  'db migrate leaves the ._ file alone instead of running it as SQL'
)
check(
  (await store.appliedCount()) === appliedBefore,
  'the ._ file is not recorded as an applied migration'
)

// 11. Running it again must be a no-op, or every deploy grows a migration.
const again = capture('app: pikku db generate (again)', 'node', [
  PIKKU,
  'db',
  'generate',
])
check(
  readdirSync(MIGRATIONS_DIR).length === 3,
  'a second generate wrote nothing'
)
check(
  again.includes('already covered by existing migrations'),
  'every source reported itself already covered'
)

// 12. What the migrated database is worth at runtime.
run('app: tsc --noEmit', TSC, ['--noEmit', '-p', 'tsconfig.json'])
run('app: runtime checks', TSX, ['src/start.ts'])

// 13. Baselining: the deployment that already has the tables but no record of
//     how they got there — the shape you get when a runtime created them at boot
//     and the migration writing them down was authored afterwards. Dropping the
//     tracking rows reproduces it exactly: same schema, no history.
console.log(
  '\n▶ baseline: a database that already has what the migrations describe'
)
await store.clearHistory()

const wouldFail = expectFailure('app: pikku db migrate (history wiped)', [
  PIKKU,
  'db',
  'migrate',
])
check(
  wouldFail.status !== 0,
  'migrate cannot rescue it — the tables it would create are already there'
)

const baselined = capture('app: pikku db baseline', 'node', [
  PIKKU,
  'db',
  'baseline',
])
check(
  baselined.includes('recorded 3 migration(s) as applied without running them'),
  'baseline adopted all three without executing any SQL'
)

const settled = capture('app: pikku db migrate (baselined)', 'node', [
  PIKKU,
  'db',
  'migrate',
])
check(
  !settled.includes(`applied ${authFile}`),
  'migrate now has nothing pending, so the history has caught up with reality'
)

// 14. And it must refuse the database it would be lying about. Baselining one
//     that is genuinely behind would bury a real gap under a history claiming
//     everything is applied.
console.log('\n▶ baseline: refuses a database that is actually behind')
await store.reset()
const refused = expectFailure('app: pikku db baseline (empty database)', [
  PIKKU,
  'db',
  'baseline',
])
check(
  refused.status !== 0,
  'baseline refused an empty database rather than recording a fiction'
)
check(
  (await store.appliedCount()) === 0,
  'the refusal recorded nothing (a partial baseline is the worst outcome)'
)

// 15. An addon whose artifact never shipped must stop the command, not be read
//     as an addon with no tables. The two were indistinguishable until the file
//     became unconditional, and the silence surfaced much later — as an addon
//     function querying a table nobody had created.
const linkedArtifact = join(
  linkPath,
  '.pikku',
  'addon',
  'db',
  'pikku-db-meta.gen.json'
)
const savedArtifact = readFileSync(linkedArtifact, 'utf8')

// ./addon is part of this project, linked as a workspace member, and its
// artifact is generated and gitignored: a fresh copy of the repository has
// none until `pikku all` runs. The db commands write it from the addon's
// db/tables.ts, as its own `pikku all` would, and read it like a built one.
console.log('\n▶ an in-repo addon with no artifact yet is read from its source')
rmSync(linkedArtifact)
const migrationsBeforeFresh = readdirSync(MIGRATIONS_DIR).sort().join()
const fresh = expectFailure(
  'app: pikku db generate (in-repo addon, artifact not built yet)',
  [PIKKU, 'db', 'generate']
)
check(
  fresh.status === 0,
  'db generate builds the in-repo addon’s declaration instead of refusing it'
)
check(
  existsSync(linkedArtifact) &&
    JSON.stringify(JSON.parse(readFileSync(linkedArtifact, 'utf8'))) ===
      JSON.stringify(JSON.parse(savedArtifact)),
  'the artifact it writes is the one pikku all publishes'
)
check(
  readdirSync(MIGRATIONS_DIR).sort().join() === migrationsBeforeFresh,
  'and the addon’s table is already covered: no migration is written'
)
// What `pikku ci` does on a fresh copy: migrate an empty database.
rmSync(linkedArtifact, { force: true })
check(
  !(await store.hasTable('labels_label')),
  'the database starts without the addon’s table'
)
const freshMigrate = expectFailure(
  'app: pikku db migrate (in-repo addon, artifact not built yet)',
  [PIKKU, 'db', 'migrate']
)
check(
  freshMigrate.status === 0,
  'db migrate reads the in-repo addon’s tables from source too'
)
check(await store.hasTable('labels_label'), 'and the addon’s table is created')
writeFileSync(linkedArtifact, savedArtifact)

// An installed addon gets no such help: the same package as a real directory
// in node_modules, without the file, is a broken publish.
console.log('\n▶ a mispackaged addon is refused, not skipped')
rmSync(linkPath, { recursive: true, force: true })
mkdirSync(join(linkPath, 'db'), { recursive: true })
for (const file of [
  'package.json',
  'pikku.config.json',
  join('db', 'tables.ts'),
]) {
  writeFileSync(join(linkPath, file), readFileSync(join(addonDir, file)))
}
const mispackaged = expectFailure('app: pikku db generate (artifact missing)', [
  PIKKU,
  'db',
  'generate',
])
check(
  mispackaged.status !== 0,
  'db generate refused an installed addon that publishes no artifact at all'
)
check(
  !existsSync(join(linkPath, '.pikku')),
  'and wrote nothing into the installed package'
)
rmSync(linkPath, { recursive: true, force: true })
symlinkSync(relative(dirname(linkPath), addonDir), linkPath, 'dir')
writeFileSync(linkedArtifact, savedArtifact)

// An addon that now publishes no tables is a declaration like any other: the
// table it declared before is a pending drop, held for approval, and not a
// declaration that has gone missing.
writeFileSync(linkedArtifact, '{}\n')
const empty = expectFailure('app: pikku db generate (empty artifact)', [
  PIKKU,
  'db',
  'generate',
])
check(
  empty.status !== 0,
  'an empty artifact drops the addon’s recorded table, so it waits for approval'
)
writeFileSync(linkedArtifact, savedArtifact)

// The addon is a declaration now, so what it publishes next is read like the
// app's own: a column it adds is added, a table it drops waits for approval,
// and a declaration that breaks a rule stops the command.
console.log('\n▶ an addon that changes its declaration is followed')
const published = JSON.parse(savedArtifact)
const publish = (value) =>
  writeFileSync(linkedArtifact, `${JSON.stringify(value)}\n`)
const knownMigrations = new Set(readdirSync(MIGRATIONS_DIR))
const generateWith = (label, ...args) => {
  console.log(`\n▶ ${label}`)
  const result = spawnSync('node', [PIKKU, 'db', 'generate', ...args], {
    cwd: here,
    encoding: 'utf8',
    env,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  process.stdout.write(output)
  const added = readdirSync(MIGRATIONS_DIR).filter(
    (f) => !knownMigrations.has(f)
  )
  const sqlAdded = added.map((f) => sqlOf(f)).join('\n')
  for (const f of added) rmSync(join(MIGRATIONS_DIR, f))
  return { status: result.status, output, sqlAdded, added }
}

publish({
  labelsLabel: {
    columns: { ...published.labelsLabel.columns, shade: { type: 'text' } },
  },
})
const grown = generateWith('app: pikku db generate (addon added a column)')
check(grown.status === 0, 'a column the addon adds is generated')
check(
  new RegExp(
    `alter table ${q('labels_label')} add column ${q('shade')}`,
    'i'
  ).test(grown.sqlAdded),
  'as an ALTER TABLE ADD COLUMN on the addon’s table'
)

publish({ labelsOther: { columns: { id: { type: 'key', primaryKey: true } } } })
const dropped = generateWith('app: pikku db generate (addon dropped a table)')
check(
  dropped.status !== 0 && dropped.added.length === 0,
  'a table the addon drops is refused: nothing is written without approval'
)
contains(dropped.output, 'DROP TABLE labels_label', 'and the refusal names it')
const approved = generateWith(
  'app: pikku db generate --allowDestructive (addon dropped a table)',
  '--allowDestructive'
)
check(
  approved.status === 0 &&
    new RegExp(`drop table ${q('labels_label')}`, 'i').test(approved.sqlAdded),
  '--allowDestructive writes the drop'
)

publish({ items: published.labelsLabel })
const unprefixed = generateWith('app: pikku db generate (unprefixed table)')
check(
  unprefixed.status !== 0 && unprefixed.output.includes('without its prefix'),
  'a table without the addon’s prefix stops the command'
)

publish({ sqlite: { sql: 'CREATE TABLE labels_label (id TEXT);', tables: {} } })
const oldArtifact = generateWith(
  'app: pikku db generate (old per-dialect artifact)'
)
check(
  oldArtifact.status !== 0 &&
    oldArtifact.output.includes('Rebuild or upgrade the addon'),
  'an artifact in the old SQL-per-dialect shape is refused'
)

// An old addon's migration created `labels_legacy`; the addon now declares it.
// The table is adopted — nothing is created — and a column the addon adds later
// is added to it, on this engine's real introspection.
const adoptSql = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.includes('app-tables'))
  .map((f) => sqlOf(f))
  .join('\n')
  .split('\n')
  .filter((line) => !line.startsWith('--'))
  .join('\n')
  .replaceAll('labels_label', 'labels_legacy')
const legacyFile = join(MIGRATIONS_DIR, '0999-labels-legacy.sql')
writeFileSync(legacyFile, `${adoptSql}\n`)
knownMigrations.add('0999-labels-legacy.sql')
publish({
  labelsLabel: published.labelsLabel,
  labelsLegacy: published.labelsLabel,
})
const adopted = generateWith('app: pikku db generate (addon adopts a table)')
check(
  adopted.status === 0 && !/create table/i.test(adopted.sqlAdded),
  'a table an old addon migration created is adopted, not created again'
)
publish({
  labelsLabel: published.labelsLabel,
  labelsLegacy: {
    columns: { ...published.labelsLabel.columns, shade: { type: 'text' } },
  },
})
const adoptedGrown = generateWith(
  'app: pikku db generate (adopted table gains a column)'
)
check(
  adoptedGrown.status === 0 &&
    new RegExp(
      `alter table ${q('labels_legacy')} add column ${q('shade')}`,
      'i'
    ).test(adoptedGrown.sqlAdded),
  'a column added to an adopted table is added with ALTER TABLE'
)
rmSync(legacyFile)
writeFileSync(linkedArtifact, savedArtifact)

// 16. The app's own declaration, from the real binary. `user` is Better Auth's:
//     declared only for its types and annotations, so its migration stays the
//     auth source's and its columns are checked against what that one made.
//     `bookmark` is the app's: generated, with its foreign key typed from
//     `user.id` — uuid on postgres — without anyone spelling that type.
console.log('\n▶ db/tables.ts: a generated table beside a declareOnly one')
const declareTables = (body) => writeFileSync(TABLES_TS, body)
const TABLES_SOURCE = (userColumns) => `import { defineTables } from '#pikku/db'

export const tables = defineTables({
  user: {
    declareOnly: true,
    columns: {
      ${userColumns}
    },
  },
  bookmark: {
    columns: {
      id: { type: 'key', primaryKey: true },
      userId: { references: 'user.id', onDelete: 'cascade', required: true },
      url: { type: 'text', required: true, security: 'pii' },
      rating: { type: 'integer', min: 1, max: 5 },
      visibility: { type: 'text', default: 'private', enum: ['private', 'shared'] },
      label: { type: 'string(32)', minLength: 2, pattern: '^[a-z]+$' },
    },
  },
})
`
const USER_COLUMNS = `id: { type: 'id', primaryKey: true },
      email: { type: 'text', security: 'pii', format: 'email' },
      emailVerified: { type: 'boolean', kind: 'bool' },`
declareTables(TABLES_SOURCE(USER_COLUMNS))
capture('app: pikku db generate (declared tables)', 'node', [
  PIKKU,
  'db',
  'generate',
])
const tablesFile = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.includes('app-tables'))
  .pop()
check(
  Boolean(tablesFile),
  `a migration was written for db/tables.ts (${tablesFile})`
)
const tablesSql = tablesFile ? sqlOf(tablesFile) : ''
contains(
  tablesSql,
  '-- pikku:tables bookmark, labels_label\n',
  'the marker names the app’s table and the addon’s, never the declareOnly one'
)
check(
  new RegExp(`create table ${q('bookmark')}`, 'i').test(tablesSql),
  'bookmark is created'
)
check(
  !new RegExp(`create table ${q('user')}`, 'i').test(tablesSql),
  'the declareOnly user table is not created again'
)
check(
  new RegExp(`${q('user_id')} ${userIdType} not null`, 'i').test(tablesSql),
  `bookmark.user_id took user.id's type (${userIdType.replace(/\\/g, '')})`
)
run('app: pikku db migrate (declared tables)', 'node', [PIKKU, 'db', 'migrate'])
const sidecar = JSON.parse(
  readFileSync(join(here, 'db', 'annotations.gen.json'), 'utf8')
)
check(
  sidecar.user?.email?.security === 'pii' &&
    sidecar.bookmark?.url?.security === 'pii',
  'the column annotations of both tables reached the sidecar'
)
check(
  /email: ColumnType<Pii</.test(
    readFileSync(join(here, '.pikku', 'db', 'schema.gen.ts'), 'utf8')
  ),
  'user.email is typed Pii<...> from its declareOnly annotation'
)
const tablesAgain = capture(
  'app: pikku db generate (declared, again)',
  'node',
  [PIKKU, 'db', 'generate']
)
check(
  readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).length === 4 &&
    tablesAgain.includes('already covered by existing migrations'),
  'a second generate writes nothing for the declaration'
)

const refusedBy = (label, subcommand = 'generate') => {
  console.log(`\n▶ ${label}`)
  const result = spawnSync('node', [PIKKU, 'db', subcommand], {
    cwd: here,
    encoding: 'utf8',
    env,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  process.stdout.write(output)
  return { status: result.status, output }
}
// Constraints: named CHECKs in the SQL on postgres and MySQL (sqlite gets none),
// types and zod from the sidecar, and the introspector of this engine reads them
// back as what generate wrote, which is the only reason the second generate
// above found nothing to do.
// Generated names carry a hash of the table and column pair: <table>_<column>_<8 hex>_<kind>_check.
const checkNamed = (column, kind) =>
  new RegExp(`bookmark_${column}_[0-9a-f]{8}_${kind}_check`)
for (const name of [
  checkNamed('rating', 'min'),
  checkNamed('rating', 'max'),
  checkNamed('visibility', 'enum'),
  checkNamed('label', 'minlength'),
]) {
  if (dialect === 'sqlite') {
    check(
      !name.test(tablesSql),
      `${name} is not generated on sqlite, which cannot change a CHECK later`
    )
  } else {
    check(name.test(tablesSql), `${name} is in the generated migration`)
  }
}
if (dialect === 'sqlite') {
  const notice = captureAll('app: pikku db generate (sqlite notice)', 'node', [
    PIKKU,
    'db',
    'generate',
  ])
  contains(
    notice,
    'not enforced by the database on SQLite',
    'db generate says the declared constraints are not enforced'
  )
  contains(
    notice,
    'CHECK ("rating" >= 1)',
    'and suggests the CHECK to add by hand'
  )
}
check(!tablesSql.includes('a-z'), 'a pattern never reaches SQL')
check(
  sidecar.bookmark?.rating?.min === 1 &&
    sidecar.bookmark?.visibility?.enum?.length === 2,
  'constraints reached the sidecar'
)
check(
  /'private' \| 'shared'/.test(
    readFileSync(join(here, '.pikku', 'db', 'schema.gen.ts'), 'utf8')
  ),
  'the enum check types visibility as a union (the CHECK round-trips)'
)
const zodGen = readFileSync(join(here, '.pikku', 'db', 'zod.gen.ts'), 'utf8')
check(
  /rating: z\.number\(\)\.int\(\)\.min\(1\)\.max\(5\)/.test(zodGen) &&
    /label: z\.string\(\)\.min\(2\)\.regex\(/.test(zodGen),
  'the generated zod schema carries min/max, length and pattern'
)
// The generated insert schema, as the runtime uses it: turned into JSON Schema
// and handed to the app's own schema service, which throws
// UnprocessableContentError for input the declaration forbids.
{
  const { z } = await import(
    pathToFileURL(join(here, 'node_modules', 'zod', 'index.js')).href
  )
  const { BookmarkInsertZ } = await import(
    pathToFileURL(join(here, '.pikku', 'db', 'zod.gen.ts')).href
  )
  const { CFWorkerSchemaService } = await import('@pikku/schema-cfworker')
  const { UnprocessableContentError } = await import('@pikku/core/errors')
  const service = new CFWorkerSchemaService({
    info() {},
    warn() {},
    error() {},
    debug() {},
  })
  service.compileSchema('BookmarkInsert', z.toJSONSchema(BookmarkInsertZ))
  const good = {
    id: randomUUID(),
    userId: randomUUID(),
    url: 'https://x',
    rating: 3,
    visibility: 'shared',
    label: 'ab',
  }
  const rejects = async (input, why) => {
    try {
      await service.validateSchema('BookmarkInsert', input)
    } catch (error) {
      check(
        error instanceof UnprocessableContentError,
        `${why}: rejected with UnprocessableContentError`
      )
      return
    }
    check(
      false,
      `${why}: rejected with UnprocessableContentError (it was accepted)`
    )
  }
  await service.validateSchema('BookmarkInsert', good)
  check(true, 'a valid insert passes the schema service')
  await service.validateSchema('BookmarkInsert', { ...good, rating: 1 })
  await service.validateSchema('BookmarkInsert', { ...good, rating: 5 })
  await rejects({ ...good, rating: 0 }, 'rating below min')
  await rejects({ ...good, rating: 6 }, 'rating above max')
  await rejects({ ...good, rating: 2.5 }, 'a non-integer rating')
  await rejects(
    { ...good, visibility: 'public' },
    'visibility outside the enum'
  )
  await rejects({ ...good, label: 'a' }, 'label shorter than minLength')
  await rejects({ ...good, label: 'AB' }, 'label that breaks the pattern')
  // (A string(32) is the column's width, not a declared maxLength: the zod
  // schema leaves it to the database, so it is not asserted here.)
}
declareTables(
  TABLES_SOURCE(USER_COLUMNS).replace(
    "rating: { type: 'integer', min: 1, max: 5 }",
    "rating: { type: 'integer', min: 1, max: 10 }"
  )
)
const filesBefore = new Set(readdirSync(MIGRATIONS_DIR))
const changedOut = captureAll(
  'app: pikku db generate (changed constraint)',
  'node',
  [PIKKU, 'db', 'generate']
)
// The declared enum round-trips through the engine's own CHECK, so the
// declaration and the database agree and the mismatch warning stays quiet.
check(
  !changedOut.includes('PKU488') &&
    !changedOut.includes('but the database has'),
  `no enum mismatch warning against the real ${dialect} CHECKs`
)
const changeFile = readdirSync(MIGRATIONS_DIR).find(
  (f) => !filesBefore.has(f) && f.includes('app-tables')
)
if (dialect === 'sqlite') {
  check(
    !changeFile,
    'changing a constraint on an existing sqlite column writes no migration (no CHECK to change)'
  )
  // The declaration now differs from the database only in a constraint sqlite
  // never enforces, so migrate, codegen and check must all go through.
  const flow = []
  for (const sub of ['migrate', 'codegen', 'check']) {
    const out = captureAll(
      `app: pikku db ${sub} (constraint-only drift)`,
      'node',
      [PIKKU, 'db', sub]
    )
    flow.push(out)
    check(
      !out.includes('do not cover db/tables.ts'),
      `db ${sub} does not refuse when only a declared constraint differs`
    )
  }
  check(
    flow.filter((o) => o.includes('not enforced by the database on SQLite'))
      .length <= 1,
    'the unenforced-constraints warning is the only notice, and appears at most once'
  )
} else {
  check(
    Boolean(changeFile),
    'changing a constraint on an existing column writes a migration'
  )
}
const changeSql = changeFile ? sqlOf(changeFile) : ''
if (dialect === 'postgres') {
  contains(changeSql, 'DROP CONSTRAINT', 'postgres drops the old check')
  contains(changeSql, 'NOT VALID', 'postgres adds the new one NOT VALID')
  contains(changeSql, 'VALIDATE CONSTRAINT', 'and validates it separately')
} else if (dialect === 'mysql') {
  contains(changeSql, 'DROP CHECK', 'mysql drops the old check')
  contains(changeSql, '-- pikku:check-probe', 'the added check carries a probe')
}
if (changeFile && dialect !== 'sqlite') {
  // Apply the replacement on the real engine, then confirm introspection
  // recognises it: nothing further to generate, no drift, no enum warning.
  const applied = captureAll(
    'app: pikku db migrate (changed constraint)',
    'node',
    [PIKKU, 'db', 'migrate']
  )
  const regenerated = captureAll(
    'app: pikku db generate (after the replacement applied)',
    'node',
    [PIKKU, 'db', 'generate']
  )
  const checked = captureAll(
    'app: pikku db check (after the replacement)',
    'node',
    [PIKKU, 'db', 'check']
  )
  check(
    !readdirSync(MIGRATIONS_DIR).some(
      (f) => !filesBefore.has(f) && f !== changeFile && f.includes('app-tables')
    ),
    'after the replacement is applied, generate has nothing more to write'
  )
  check(
    ![applied, regenerated, checked].some(
      (o) => o.includes('PKU488') || o.includes('but the database has')
    ),
    'and none of migrate, generate or check reports an enum mismatch'
  )
}
// On an engine the replacement was applied there, so its file stays: the ledger
// records it, and a migration later written under the same name would drift.
if (changeFile && dialect === 'sqlite') {
  rmSync(join(MIGRATIONS_DIR, changeFile), { force: true })
}

// 16b. Destructive generate: a column and a table that left db/tables.ts are
//      listed and not written without approval; approved, they are written
//      marked, `migrate` stops on them until it is allowed too, and the rows
//      that stay are untouched. Every engine, because what a drop does to an
//      index, a check or a key is the engine's to say. (On postgres and MySQL
//      `legacy` carries generated checks, which go with the column.)
{
  const saved = readFileSync(TABLES_TS, 'utf8')
  const probeSource = (probeColumns, tag) =>
    saved.replace(
      /\}\)\n$/,
      `  probe: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      title: { type: 'text', required: true },
      ${probeColumns}
    },
  },
${tag ? "  tag: { columns: { id: { type: 'integer', primaryKey: true } } },\n" : ''}})
`
    )
  const migrationFiles = () =>
    readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql'))

  declareTables(
    probeSource(
      `legacy: { type: 'integer', min: 0, max: 9 },
      code: { type: 'text', index: true },`,
      true
    )
  )
  capture('app: pikku db generate (probe and tag)', 'node', [
    PIKKU,
    'db',
    'generate',
  ])
  run('app: pikku db migrate (probe and tag)', 'node', [PIKKU, 'db', 'migrate'])
  await store.exec(
    "INSERT INTO probe (id, title, legacy, code) VALUES (1, 'keep me', 5, 'c')"
  )
  await store.exec('INSERT INTO tag (id) VALUES (1)')

  declareTables(probeSource('', false))
  const knownFiles = new Set(migrationFiles())
  const filesBefore = knownFiles.size
  const unapproved = refusedBy('app: pikku db generate (drops, not approved)')
  check(
    unapproved.status !== 0 &&
      unapproved.output.includes('DROP COLUMN probe.legacy') &&
      unapproved.output.includes('DROP COLUMN probe.code') &&
      unapproved.output.includes('DROP TABLE tag') &&
      unapproved.output.includes('--allowDestructive'),
    'generate lists each drop and says how to approve it'
  )
  check(
    migrationFiles().length === filesBefore,
    'and writes nothing without approval'
  )

  run('app: pikku db generate --allowDestructive', 'node', [
    PIKKU,
    'db',
    'generate',
    '--allowDestructive',
  ])
  const dropFile = migrationFiles().find((f) => !knownFiles.has(f))
  const dropSql = dropFile ? sqlOf(dropFile) : ''
  check(
    migrationFiles().length === filesBefore + 1 &&
      /^-- pikku:destructive DROP COLUMN probe\.legacy/m.test(dropSql) &&
      /^-- pikku:destructive DROP COLUMN probe\.code/m.test(dropSql) &&
      /^-- pikku:destructive DROP TABLE tag/m.test(dropSql) &&
      !/cascade/i.test(dropSql),
    `approved, one file carries the three drops, each marked (${dropFile})`
  )

  const stopped = refusedBy(
    'app: pikku db migrate (drops, not allowed)',
    'migrate'
  )
  check(
    stopped.status !== 0 && stopped.output.includes('PKU-DB-DESTRUCTIVE'),
    'migrate stops on the marked drops'
  )
  check(
    (await store.rows('SELECT legacy FROM probe')).length === 1 &&
      (await store.hasTable('tag')),
    'and nothing was dropped'
  )
  run('app: pikku db migrate --allowDestructive (drops)', 'node', [
    PIKKU,
    'db',
    'migrate',
    '--allowDestructive',
  ])
  const kept = await store.rows('SELECT id, title FROM probe')
  check(
    kept.length === 1 && kept[0].title === 'keep me',
    `${dialect}: the row and its remaining column survived the drops`
  )
  check(
    (await store.tryExec('SELECT legacy FROM probe')) !== undefined &&
      (await store.tryExec('SELECT code FROM probe')) !== undefined &&
      !(await store.hasTable('tag')),
    `${dialect}: the columns and the table are gone`
  )
  check(
    migrationFiles().length === filesBefore + 1 &&
      !capture('app: pikku db generate (drops settled)', 'node', [
        PIKKU,
        'db',
        'generate',
      ]).includes('wrote'),
    'a further generate writes nothing'
  )

  // 16c. A column renamed with `renamedFrom` keeps its rows. On MySQL the engine
  //      refuses to rename a column a CHECK still names, so the old checks are
  //      dropped in the file that renames and the new ones are added in the
  //      next: the order is what is tested here, against the real server.
  await store.exec(
    'CREATE TABLE rename_probe (id INTEGER PRIMARY KEY, v INTEGER)'
  )
  if (useMysql) {
    await store.exec(
      'ALTER TABLE rename_probe ADD CONSTRAINT rename_probe_v_chk CHECK (v >= 0)'
    )
  }
  const renameRefusal = await store.tryExec(
    'ALTER TABLE rename_probe RENAME COLUMN v TO w'
  )
  check(
    useMysql
      ? /cannot be dropped or renamed/.test(renameRefusal ?? '')
      : renameRefusal === undefined,
    useMysql
      ? 'mysql: the server refuses to rename a column a CHECK uses'
      : `${dialect}: a plain RENAME COLUMN is accepted`
  )
  await store.exec('DROP TABLE rename_probe')

  declareTables(
    probeSource(`score: { type: 'integer', min: 0, max: 9 },`, false)
  )
  run('app: pikku db generate (score column)', 'node', [
    PIKKU,
    'db',
    'generate',
  ])
  run('app: pikku db migrate (score column)', 'node', [PIKKU, 'db', 'migrate'])
  await store.exec(
    "INSERT INTO probe (id, title, score) VALUES (2, 'renamed', 7)"
  )

  declareTables(
    probeSource(
      `points: { type: 'integer', min: 0, max: 9, renamedFrom: 'score' },`,
      false
    )
  )
  const beforeRename = new Set(migrationFiles())
  const renameOutput = captureAll('app: pikku db generate (rename)', 'node', [
    PIKKU,
    'db',
    'generate',
  ])
  const renameFiles = migrationFiles()
    .sort()
    .filter((f) => !beforeRename.has(f))
    .map(sqlOf)
  check(
    !renameOutput.includes('--allowDestructive') &&
      renameFiles.length === (dialect === 'sqlite' ? 1 : 2) &&
      /RENAME COLUMN/.test(renameFiles[0]) &&
      !/DROP COLUMN|pikku:destructive/.test(renameFiles.join('\n')),
    `${dialect}: a rename is written without approval, as a rename and not a drop`
  )
  if (dialect !== 'sqlite') {
    check(
      /DROP (CONSTRAINT|CHECK)[^;]*score[^;]*;[^]*RENAME COLUMN/i.test(
        renameFiles[0]
      ) &&
        !/ADD CONSTRAINT/i.test(renameFiles[0]) &&
        /ADD CONSTRAINT[^;]*points/i.test(renameFiles[1]),
      `${dialect}: the old check goes before the rename, the new one comes in the next file`
    )
  }
  run('app: pikku db migrate (rename)', 'node', [PIKKU, 'db', 'migrate'])
  const moved = await store.rows('SELECT id, points FROM probe WHERE id = 2')
  check(
    moved.length === 1 && Number(moved[0].points) === 7,
    `${dialect}: the row kept its value under the new name`
  )
  check(
    dialect === 'sqlite' ||
      /check|constraint/i.test(
        (await store.tryExec(
          "INSERT INTO probe (id, title, points) VALUES (3, 'x', 99)"
        )) ?? ''
      ),
    `${dialect}: the new name is held to the bound`
  )
  const settled = captureAll(
    'app: pikku db generate (rename settled)',
    'node',
    [PIKKU, 'db', 'generate']
  )
  check(
    !settled.includes('wrote') &&
      /already renamed from 'score'.*delete renamedFrom/.test(settled),
    'a further generate writes nothing and says to delete renamedFrom'
  )

  // 16d. A table renamed with `renamedFrom` keeps its rows. The rename is one
  //      file with no drop in it, what the engine names after the table moves
  //      with it, a foreign key in another table follows the new name, and
  //      `db check` finds nothing left to say.
  const shelf = (name, renamed, widget = true) => `  ${name}: {
    ${renamed ? "renamedFrom: 'desk'," : ''}
    columns: {
      id: { type: 'integer', primaryKey: true },
      title: { type: 'text', required: true },
      size: { type: 'integer', min: 0, max: 9 },
      ownerId: { type: 'integer', references: 'probe.id' },
      touched: { type: 'timestamptz', onUpdate: { now: true } },
    },
    indexes: [{ columns: ['title'] }],
    unique: [['title', 'size']],
  },
${
  widget
    ? `  widget: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      deskId: { type: 'integer', references: '${name}.id' },
    },
  },
`
    : ''
}`
  const withShelf = (name, renamed, widget = true) =>
    probeSource(`points: { type: 'integer', min: 0, max: 9 },`, false).replace(
      /\}\)\n$/,
      `${shelf(name, renamed, widget)}})\n`
    )
  const objectNames = async (table) => {
    if (useMysql) {
      const rows = await store.rows(
        `SELECT index_name AS name FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = '${table}'
         UNION
         SELECT constraint_name AS name FROM information_schema.table_constraints
         WHERE table_schema = DATABASE() AND table_name = '${table}'`
      )
      return rows.map((r) => r.name)
    }
    if (usePostgres) {
      const rows = await store.rows(
        `SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public' AND tablename = '${table}'
         UNION SELECT conname FROM pg_constraint WHERE conrelid = 'public.${table}'::regclass
         UNION SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.${table}'::regclass AND NOT tgisinternal`
      )
      return rows.map((r) => r.name)
    }
    const rows = await store.rows(
      `SELECT name FROM sqlite_master WHERE tbl_name = '${table}' AND type IN ('index', 'trigger')`
    )
    return rows.map((r) => r.name)
  }
  const isCheck = (name) => /_check$/.test(name)

  declareTables(withShelf('desk', false))
  run('app: pikku db generate (desk and widget)', 'node', [
    PIKKU,
    'db',
    'generate',
  ])
  run('app: pikku db migrate (desk and widget)', 'node', [
    PIKKU,
    'db',
    'migrate',
  ])
  await store.exec(
    "INSERT INTO probe (id, title, points) VALUES (10, 'owner', 1)"
  )
  await store.exec(
    "INSERT INTO desk (id, title, size, owner_id) VALUES (1, 'mine', 3, 10)"
  )
  await store.exec('INSERT INTO widget (id, desk_id) VALUES (1, 1)')
  const deskNames = await objectNames('desk')
  check(
    deskNames.some((n) => n.startsWith('desk_')),
    `${dialect}: the table's own indexes carry its name before the rename (${deskNames.join(', ')})`
  )

  declareTables(withShelf('dashboard', true))
  const beforeTableRename = new Set(migrationFiles())
  const tableRenameOutput = captureAll(
    'app: pikku db generate (table rename)',
    'node',
    [PIKKU, 'db', 'generate']
  )
  const tableRenameFiles = migrationFiles()
    .sort()
    .filter((f) => !beforeTableRename.has(f))
    .map(sqlOf)
  check(
    !tableRenameOutput.includes('--allowDestructive') &&
      /ALTER TABLE ["`]desk["`] RENAME TO ["`]dashboard["`];/.test(
        tableRenameFiles[0] ?? ''
      ) &&
      !/DROP TABLE|pikku:destructive/.test(tableRenameFiles.join('\n')),
    `${dialect}: a table rename is written without approval, as a rename and not a drop`
  )
  run('app: pikku db migrate (table rename)', 'node', [PIKKU, 'db', 'migrate'])

  const shelved = await store.rows(
    'SELECT id, title, size, owner_id FROM dashboard ORDER BY id'
  )
  check(
    !(await store.hasTable('desk')) &&
      shelved.length === 1 &&
      shelved[0].title === 'mine' &&
      Number(shelved[0].size) === 3 &&
      Number(shelved[0].owner_id) === 10,
    `${dialect}: the row is in dashboard with its values, and desk is gone`
  )
  const joined = await store.rows(
    'SELECT widget.id FROM widget JOIN dashboard ON dashboard.id = widget.desk_id'
  )
  check(
    joined.length === 1,
    `${dialect}: the widget row still reaches its dashboard row`
  )
  if (dialect === 'sqlite') {
    const keys = await store.rows(
      `SELECT "table" AS target FROM pragma_foreign_key_list('widget')`
    )
    check(
      keys.length === 1 && keys[0].target === 'dashboard',
      'sqlite: the foreign key of widget points at dashboard'
    )
  } else {
    const dangling = await store.tryExec(
      'INSERT INTO widget (id, desk_id) VALUES (2, 99)'
    )
    check(
      /foreign key|constraint/i.test(dangling ?? ''),
      `${dialect}: the engine enforces the foreign key to the new name`
    )
    check(
      (await store.tryExec(
        'INSERT INTO widget (id, desk_id) VALUES (3, 1)'
      )) === undefined,
      `${dialect}: a widget can be added for the existing dashboard row`
    )
  }

  const dashboardNames = await objectNames('dashboard')
  const expected = deskNames
    .filter((n) => !isCheck(n))
    .map((n) => n.replaceAll('desk', 'dashboard'))
    .sort()
  const actual = dashboardNames.filter((n) => !isCheck(n)).sort()
  check(
    JSON.stringify(expected) === JSON.stringify(actual),
    `${dialect}: indexes, keys and triggers are named as a fresh dashboard would have them (${actual.join(', ')})`
  )
  check(
    !dashboardNames.some((n) => /desk/.test(n)),
    `${dialect}: nothing left on dashboard is named for desk`
  )
  if (dialect !== 'sqlite') {
    check(
      dashboardNames.filter(isCheck).length ===
        deskNames.filter(isCheck).length &&
        dashboardNames.filter(isCheck).every((n) => n.startsWith('dashboard_')),
      `${dialect}: the generated checks were re-added under dashboard's name`
    )
  }
  const settledTable = captureAll(
    'app: pikku db generate (table rename settled)',
    'node',
    [PIKKU, 'db', 'generate']
  )
  check(
    !settledTable.includes('wrote') &&
      /dashboard is already renamed from 'desk'.*delete renamedFrom/.test(
        settledTable
      ),
    'a further generate writes nothing and says to delete renamedFrom'
  )
  check(
    captureAll('app: pikku db check (table rename)', 'node', [
      PIKKU,
      'db',
      'check',
    ]).includes('db check: the database matches its migrations'),
    'db check reports the database matches its migrations'
  )
  for (const remaining of [withShelf('dashboard', false, false), undefined]) {
    declareTables(
      remaining ??
        probeSource(`points: { type: 'integer', min: 0, max: 9 },`, false)
    )
    run('app: pikku db generate --allowDestructive (shelf tables)', 'node', [
      PIKKU,
      'db',
      'generate',
      '--allowDestructive',
    ])
    run('app: pikku db migrate --allowDestructive (shelf tables)', 'node', [
      PIKKU,
      'db',
      'migrate',
      '--allowDestructive',
    ])
  }

  // Add a required generated column to populated rows, then replay its DDL.
  const computedProbe = (factor, limit) =>
    probeSource(
      `points: { type: 'integer', min: 0, max: 9 },
    multiplier: { type: 'integer', required: true, default: 2,
      ${limit ? 'check: (row, op) => op.greaterThan(row.multiplier, 0),' : ''} },
    totalPoints: { type: 'integer', required: true,
      computed: ${factor === true ? 'true' : `(row, op) => op.multiply(row.multiplier, ${factor})`} },`,
      false
    ).replace(
      'probe: {',
      limit
        ? `probe: {
    checks: { fits: (row, op) => op.atMost(row.points, op.add(row.multiplier, ${limit})) },`
        : 'probe: {'
    )
  const limit = dialect === 'sqlite' ? undefined : 5
  declareTables(computedProbe(true, limit))
  const missingFormula = refusedBy('app: computed without a migration')
  check(
    missingFormula.status !== 0 &&
      missingFormula.output.includes('no migration creates it'),
    'computed: true cannot create an ordinary column'
  )
  declareTables(computedProbe(3, limit))
  const applyProbe = () => {
    for (const command of ['generate', 'migrate'])
      captureAll(`app: pikku db ${command} (computed columns)`, 'node', [
        PIKKU,
        'db',
        command,
      ])
  }
  applyProbe()
  const total = async () =>
    Number(
      (await store.rows('SELECT total_points FROM probe WHERE id = 2'))[0]
        .total_points
    )
  check((await total()) === 6, 'existing rows have a computed value')
  await store.exec('UPDATE probe SET multiplier = 3 WHERE id = 2')
  check((await total()) === 9, 'the database recomputes after updates')
  check(
    /totalPoints: ColumnType<[^\n]+never, never>/.test(
      readFileSync(join(here, '.pikku', 'db', 'schema.gen.ts'), 'utf8')
    ),
    'computed values are read-only in Kysely'
  )
  const before = migrationFiles().length
  captureAll('app: regenerate computed columns', 'node', [
    PIKKU,
    'db',
    'generate',
  ])
  check(
    migrationFiles().length === before,
    'computed columns and checks round-trip'
  )
  declareTables(computedProbe(true, limit))
  captureAll('app: let migrations own the existing formula', 'node', [
    PIKKU,
    'db',
    'generate',
  ])
  check(
    migrationFiles().length === before,
    'computed: true accepts a matching generated column without rewriting it'
  )
  declareTables(computedProbe(4, limit))
  const changed = refusedBy(
    'app: changing a computed expression requires a manual migration'
  )
  check(
    changed.status !== 0 && changed.output.includes('computed expression'),
    'changing the formula is refused'
  )
  if (limit) {
    check(
      /rule_check/.test(
        await store.tryExec('UPDATE probe SET points = 9 WHERE id = 2')
      ),
      'both columns participate in the row check'
    )
    check(
      /custom_check/.test(
        await store.tryExec('UPDATE probe SET multiplier = 0 WHERE id = 1')
      ),
      'the column check is enforced'
    )
    declareTables(computedProbe(3, 6))
    applyProbe()
    await store.exec('UPDATE probe SET points = 9 WHERE id = 2')
    declareTables(computedProbe(3))
    applyProbe()
    await store.exec('UPDATE probe SET multiplier = 0 WHERE id = 2')
    check(
      (await total()) === 0,
      'removing both checks preserves the computed column'
    )
  }

  if (useMysql) {
    const pair = (renamed) => {
      const low = renamed ? 'minQty' : 'floorQty'
      const high = renamed ? 'maxQty' : 'ceilingQty'
      return computedProbe(3)
        .replace(
          'probe: {',
          `probe: { checks: { fitsPair: (r, op) => op.atMost(r.${low}, r.${high}) },`
        )
        .replace(
          'multiplier: {',
          `
        ${low}: { type: 'integer', ${renamed ? "renamedFrom: 'floorQty'," : ''} check: (r, op) => op.greaterThan(r.${low}, 0) },
        ${high}: { type: 'integer', ${renamed ? "renamedFrom: 'ceilingQty'," : ''} },
        multiplier: {`
        )
    }
    declareTables(pair(false))
    applyProbe()
    await store.exec(
      'UPDATE probe SET floor_qty = 2, ceiling_qty = 4 WHERE id = 2'
    )
    declareTables(pair(true))
    applyProbe()
    const [row] = await store.rows(
      'SELECT min_qty, max_qty FROM probe WHERE id = 2'
    )
    check(
      Number(row.min_qty) === 2 && Number(row.max_qty) === 4,
      'both renamed columns retain their values'
    )
    check(
      /rule_check/.test(
        await store.tryExec('UPDATE probe SET min_qty = 5 WHERE id = 2')
      ),
      'the renamed pair still enforces the row check'
    )
    check(
      /custom_check/.test(
        await store.tryExec('UPDATE probe SET min_qty = 0 WHERE id = 2')
      ),
      'the renamed column still enforces its check'
    )
    const count = migrationFiles().length
    captureAll('app: regenerate renamed pair', 'node', [
      PIKKU,
      'db',
      'generate',
    ])
    check(
      migrationFiles().length === count,
      'regenerating the renamed checks is stable'
    )
  }

  // The probe table was only for this: take it out of the declaration too.
  writeFileSync(TABLES_TS, saved)
  run('app: pikku db generate --allowDestructive (probe table)', 'node', [
    PIKKU,
    'db',
    'generate',
    '--allowDestructive',
  ])
  run('app: pikku db migrate --allowDestructive (probe table)', 'node', [
    PIKKU,
    'db',
    'migrate',
    '--allowDestructive',
  ])
  check(
    !(await store.hasTable('probe')),
    `${dialect}: a table with data in it is dropped once approved twice`
  )
}

// 17. Real-engine behaviour of the generated checks that only a server settles.
//     (Postgres and MySQL; sqlite writes no checks.)
if (dialect !== 'sqlite') {
  const baseDeclaration = TABLES_SOURCE(USER_COLUMNS).replace(
    "rating: { type: 'integer', min: 1, max: 5 }",
    "rating: { type: 'integer', min: 1, max: 10 }"
  )
  const withTables = (extra) =>
    baseDeclaration.replace(/\}\)\n$/, `${extra}})\n`)
  const newMigration = (before) =>
    readdirSync(MIGRATIONS_DIR).find((f) => !before.has(f))
  const generateNew = (label) => {
    const before = new Set(readdirSync(MIGRATIONS_DIR))
    const output = captureAll(label, 'node', [PIKKU, 'db', 'generate'])
    const file = newMigration(before)
    return { output, file, sql: file ? sqlOf(file) : '' }
  }
  const handMigration = (name, body) =>
    writeFileSync(join(MIGRATIONS_DIR, name), body)

  // 17a. Two tables whose joined names read the same: `sales_line.qty` and
  //      `sales.line_qty`. MySQL keeps check names schema-wide, so a name built
  //      by joining with `_` would be `sales_line_qty_min_check` twice and the
  //      second migration would be refused as a duplicate.
  declareTables(
    withTables(`  sales_line: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      qty: { type: 'integer', min: 0, max: 9 },
    },
  },
  sales: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      lineQty: { type: 'integer', min: 0, max: 9 },
      kind: { type: 'text', enum: ['a', 'b'] },
    },
  },
`)
  )
  const created = generateNew(
    'app: pikku db generate (two tables, one joined name)'
  )
  check(
    Boolean(created.file),
    'both colliding tables were written to a migration'
  )
  const applied = captureAll(
    'app: pikku db migrate (colliding names)',
    'node',
    [PIKKU, 'db', 'migrate']
  )
  check(
    !/duplicate check constraint name/i.test(applied),
    `${dialect}: both migrations apply, no duplicate check constraint name`
  )
  const names = await store.checkNames()
  check(
    names.filter((n) =>
      /^sales(_line)?_(qty|line_qty)_[0-9a-f]{8}_(min|max)_check$/.test(n)
    ).length === 4 && new Set(names).size === names.length,
    `${dialect} holds four distinct generated names for the two tables (${names.join(', ')})`
  )
  check(
    (await store.tryExec(
      "INSERT INTO sales (id, line_qty, kind) VALUES (1, 5, 'a')"
    )) === undefined &&
      Boolean(
        await store.tryExec('INSERT INTO sales_line (id, qty) VALUES (1, 10)')
      ),
    `${dialect} enforces each table's own bound (sales_line.qty rejects 10)`
  )

  // 17b. The checks of a table a person renamed by hand. The docs tell them to
  //      write the rename; the generated checks keep the names the old table
  //      hashed into, and they must not go on enforcing the old rule.
  handMigration(
    `${String(readdirSync(MIGRATIONS_DIR).length + 1).padStart(4, '0')}-hand-rename.sql`,
    `ALTER TABLE ${q('sales')} RENAME TO ${q('orders')};\n` +
      `ALTER TABLE ${q('orders')} ADD CONSTRAINT ${q('orders_not_thirteen')} CHECK (${q('line_qty')} <> 13);\n`
  )
  declareTables(
    withTables(`  sales_line: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      qty: { type: 'integer', min: 0, max: 9 },
    },
  },
  orders: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      lineQty: { type: 'integer', min: 0, max: 20 },
      kind: { type: 'text', enum: ['a', 'b', 'c'] },
    },
  },
`)
  )
  // The hand rename is applied but the checks keep their old names: db check
  // must say so, with the reason, before generate writes anything.
  // (migrate applies the rename, then reports the declaration is ahead.)
  refusedBy('app: pikku db migrate (the hand rename only)', 'migrate')
  const stale = refusedBy(
    'app: pikku db check (stale generated checks)',
    'check'
  )
  check(
    stale.status !== 0 &&
      /sales_line_qty_[0-9a-f]{8}_max_check|sales_.*_max_check/.test(
        stale.output
      ) &&
      /has since been renamed/.test(stale.output),
    `${dialect}: db check fails on a generated check named for the old table, and says why`
  )
  const renamed = generateNew(
    'app: pikku db generate (after a hand-written rename)'
  )
  const drops = (column, kind) =>
    new RegExp(
      `DROP (?:CONSTRAINT|CHECK) ${q(`sales_${column}_[0-9a-f]{8}_${kind}_check`).replace(/[`"]/g, '[`"]')}`
    ).test(renamed.sql)
  check(
    drops('line_qty', 'max') && drops('kind', 'enum'),
    'generate drops the checks still named for sales, not only adds the new ones'
  )
  check(
    !renamed.sql.includes('orders_not_thirteen'),
    'a check named by hand is left alone'
  )
  captureAll('app: pikku db migrate (renamed table)', 'node', [
    PIKKU,
    'db',
    'migrate',
  ])
  check(
    (await store.tryExec(
      "INSERT INTO orders (id, line_qty, kind) VALUES (11, 15, 'c')"
    )) === undefined,
    `${dialect}: line_qty 15 and kind 'c' are accepted once the stale checks are gone`
  )
  check(
    Boolean(
      await store.tryExec(
        "INSERT INTO orders (id, line_qty, kind) VALUES (12, 25, 'a')"
      )
    ) &&
      Boolean(
        await store.tryExec(
          "INSERT INTO orders (id, line_qty, kind) VALUES (13, 1, 'd')"
        )
      ),
    `${dialect}: the widened bounds still refuse 25 and 'd'`
  )
  check(
    Boolean(
      await store.tryExec(
        "INSERT INTO orders (id, line_qty, kind) VALUES (14, 13, 'a')"
      )
    ),
    `${dialect}: the hand-written check still enforces`
  )
  const again = generateNew(
    'app: pikku db generate (after the rename was applied)'
  )
  check(!again.file, 'a second generate writes nothing')
  const checkedAfterRename = captureAll(
    'app: pikku db check (after the rename)',
    'node',
    [PIKKU, 'db', 'check']
  )
  check(
    !/stale|no longer declared/i.test(checkedAfterRename),
    'db check reports no stale generated check'
  )

  // 17c. A populated table through every kind of change: each constraint
  //      added on an existing column (validated against the rows already in
  //      it), every bound changed (MySQL swaps through an interim name), and
  //      every constraint removed again.
  const ledgerDeclaration = (columns) =>
    withTables(`  sales_line: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      qty: { type: 'integer', min: 0, max: 9 },
    },
  },
  orders: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      lineQty: { type: 'integer', min: 0, max: 20 },
      kind: { type: 'text', enum: ['a', 'b', 'c'] },
    },
  },
  ledger: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      ${columns}
    },
  },
`)
  const ledgerNames = async () =>
    (await store.checkNames()).filter((n) => n.startsWith('ledger_'))
  const apply = (label) => captureAll(label, 'node', [PIKKU, 'db', 'migrate'])
  const rejected = async (sql) => Boolean(await store.tryExec(sql))

  declareTables(
    ledgerDeclaration(`qty: { type: 'integer' },
      kind: { type: 'text' },
      code: { type: 'string(8)' },`)
  )
  generateNew('app: pikku db generate (a plain ledger)')
  apply('app: pikku db migrate (a plain ledger)')
  check(
    (await store.tryExec(
      "INSERT INTO ledger (id, qty, kind, code) VALUES (1, 3, 'a', 'abc')"
    )) === undefined,
    `${dialect}: the ledger is populated before any constraint exists`
  )

  declareTables(
    ledgerDeclaration(`qty: { type: 'integer', min: 1, max: 5 },
      kind: { type: 'text', enum: ['a'] },
      code: { type: 'string(8)', minLength: 2, maxLength: 6 },`)
  )
  const added = generateNew(
    'app: pikku db generate (constraints on a populated table)'
  )
  check(
    dialect === 'postgres'
      ? added.sql.includes('NOT VALID') &&
          added.sql.includes('VALIDATE CONSTRAINT')
      : added.sql.includes('-- pikku:check-probe'),
    `${dialect}: the constraints are added the way this engine allows on a populated table`
  )
  apply('app: pikku db migrate (constraints on a populated table)')
  check(
    (await ledgerNames()).length === 5,
    `${dialect}: all five kinds exist on the ledger (${(await ledgerNames()).join(', ')})`
  )
  for (const [why, sql] of [
    ['qty above max', 'INSERT INTO ledger (id, qty) VALUES (2, 9)'],
    ['qty below min', 'INSERT INTO ledger (id, qty) VALUES (3, 0)'],
    ['kind outside the enum', "INSERT INTO ledger (id, kind) VALUES (4, 'z')"],
    ['code too short', "INSERT INTO ledger (id, code) VALUES (5, 'x')"],
    ['code too long', "INSERT INTO ledger (id, code) VALUES (6, 'abcdefg')"],
  ]) {
    check(
      await rejected(sql),
      `${dialect}: the added constraint refuses ${why}`
    )
  }

  declareTables(
    ledgerDeclaration(`qty: { type: 'integer', min: 0, max: 8 },
      kind: { type: 'text', enum: ['a', 'b'] },
      code: { type: 'string(8)', minLength: 1, maxLength: 7 },`)
  )
  generateNew('app: pikku db generate (every bound changed)')
  apply('app: pikku db migrate (every bound changed)')
  const changed = await ledgerNames()
  check(
    changed.length === 5 && !changed.some((n) => n.startsWith('pikku_next_')),
    `${dialect}: the five checks were replaced in place, none left behind (${changed.join(', ')})`
  )
  check(
    (await store.tryExec(
      "INSERT INTO ledger (id, qty, kind, code) VALUES (7, 8, 'b', 'abcdefg')"
    )) === undefined,
    `${dialect}: the widened bounds accept what the old ones refused`
  )
  check(
    (await rejected('INSERT INTO ledger (id, qty) VALUES (8, 9)')) &&
      (await rejected("INSERT INTO ledger (id, kind) VALUES (9, 'c')")),
    `${dialect}: the new bounds still refuse what is outside them`
  )

  declareTables(
    ledgerDeclaration(`qty: { type: 'integer' },
      kind: { type: 'text' },
      code: { type: 'string(8)' },`)
  )
  generateNew('app: pikku db generate (every constraint removed)')
  apply('app: pikku db migrate (every constraint removed)')
  check(
    (await ledgerNames()).length === 0,
    `${dialect}: removing the declarations dropped all five checks`
  )
  check(
    (await store.tryExec(
      "INSERT INTO ledger (id, qty, kind, code) VALUES (10, 99, 'z', 'x')"
    )) === undefined,
    `${dialect}: and the column takes any value again`
  )
  check(
    !generateNew('app: pikku db generate (ledger settled)').file,
    `${dialect}: a further generate writes nothing`
  )

  // 17d. A column a person renamed by hand (`RENAME COLUMN`) with the bounds
  //      changed: the check named for the old column keeps enforcing the old
  //      rule on the new column unless generate drops it.
  const gadgetDeclaration = (column, bounds) =>
    ledgerDeclaration(`qty: { type: 'integer' },
      kind: { type: 'text' },
      code: { type: 'string(8)' },`).replace(
      /\}\)\n$/,
      `  gadget: {
    columns: {
      id: { type: 'integer', primaryKey: true },
      ${column}: { type: 'integer', ${bounds} },
    },
  },
})
`
    )
  declareTables(gadgetDeclaration('width', 'min: 0, max: 9'))
  const gadgetFirst = generateNew('app: pikku db generate (gadget.width)')
  apply('app: pikku db migrate (gadget.width)')
  const renameName = `${String(readdirSync(MIGRATIONS_DIR).length + 1).padStart(4, '0')}-hand-rename-column.sql`
  const renameSql = `ALTER TABLE ${q('gadget')} RENAME COLUMN ${q('width')} TO ${q('breadth')};\n`
  declareTables(gadgetDeclaration('breadth', 'min: 0, max: 20'))
  if (useMysql) {
    // MySQL refuses to rename a column a CHECK still uses, so a hand-written
    // rename there drops the checks first and generate adds the new ones.
    handMigration(renameName, renameSql)
    const refused = refusedBy(
      'app: pikku db migrate (rename under a check)',
      'migrate'
    )
    check(
      refused.status !== 0 &&
        /cannot be dropped or renamed/.test(refused.output),
      'mysql: renaming a column a check uses is refused by the engine'
    )
    const names = [
      ...gadgetFirst.sql.matchAll(
        /gadget_width_[0-9a-f]{8}_(?:min|max)_check/g
      ),
    ].map((m) => m[0])
    handMigration(
      renameName,
      `ALTER TABLE ${q('gadget')} ${[...new Set(names)].map((n) => `DROP CHECK ${q(n)}`).join(', ')};\n${renameSql}`
    )
    refusedBy(
      'app: pikku db migrate (the column rename, checks dropped first)',
      'migrate'
    )
    generateNew('app: pikku db generate (new bounds under breadth)')
    apply('app: pikku db migrate (breadth bounds)')
  } else {
    handMigration(renameName, renameSql)
    refusedBy('app: pikku db migrate (the column rename only)', 'migrate')
    const staleColumn = refusedBy(
      'app: pikku db check (gadget checks named for width)',
      'check'
    )
    check(
      staleColumn.status !== 0 &&
        /gadget_width_[0-9a-f]{8}_max_check/.test(staleColumn.output),
      `${dialect}: db check names the check still held under the old column name`
    )
    const columnRenamed = generateNew(
      'app: pikku db generate (after the column rename)'
    )
    check(
      /DROP (?:CONSTRAINT|CHECK) [`"]gadget_width_[0-9a-f]{8}_max_check[`"]/.test(
        columnRenamed.sql
      ) &&
        /DROP (?:CONSTRAINT|CHECK) [`"]gadget_width_[0-9a-f]{8}_min_check[`"]/.test(
          columnRenamed.sql
        ),
      'generate drops both checks still named for width'
    )
    apply('app: pikku db migrate (column renamed)')
  }
  check(
    (await store.tryExec('INSERT INTO gadget (id, breadth) VALUES (1, 15)')) ===
      undefined,
    `${dialect}: breadth 15 is accepted, the old max of 9 no longer enforces`
  )
  check(
    (await rejected('INSERT INTO gadget (id, breadth) VALUES (2, 25)')) &&
      (await rejected('INSERT INTO gadget (id, breadth) VALUES (3, -1)')),
    `${dialect}: the new bounds refuse 25 and -1`
  )
  check(
    !generateNew('app: pikku db generate (gadget settled)').file,
    `${dialect}: a further generate writes nothing`
  )
}

declareTables(
  TABLES_SOURCE(`id: { type: 'id', primaryKey: true },
      email: { type: 'integer' },`)
)
const mismatch = refusedBy('app: pikku db generate (declareOnly type mismatch)')
check(
  mismatch.status !== 0 &&
    mismatch.output.includes(
      "does not hold the 'integer' db/tables.ts declares"
    ),
  'a declareOnly column typed unlike the real one is refused'
)
declareTables(
  `export const tables = { statements: [(db) => db.schema.createTable('x')] }\n`
)
const oldShape = refusedBy('app: pikku db generate (old statements shape)')
check(
  oldShape.status !== 0 && oldShape.output.includes('docs/MIGRATION.md'),
  'the old statements shape is refused with a pointer to MIGRATION.md'
)
rmSync(TABLES_TS, { force: true })

// 18. MariaDB cannot be the target: it would take a CHECK it enforces
//     differently, so generate refuses before writing anything. In CI the
//     server is a service container and its absence is a failure, not a skip.
if (useMysql) {
  const mariadbUrl = process.env.MARIADB_URL
  if (!mariadbUrl) {
    check(
      !process.env.CI,
      'MARIADB_URL must point at a MariaDB server in CI (the refusal is only proved against a real one)'
    )
    console.log('\n· MariaDB refusal not run here: set MARIADB_URL to run it')
  } else {
    // A project meeting MariaDB for the first time: the earlier migrations that
    // carry CHECKs are set aside, so the declaration is new to this server.
    const aside = mkdtempSync(join(tmpdir(), 'pikku-mariadb-aside-'))
    const moved = readdirSync(MIGRATIONS_DIR).filter((f) =>
      /app-tables|hand-/.test(f)
    )
    for (const f of moved) renameSync(join(MIGRATIONS_DIR, f), join(aside, f))
    try {
      declareTables(TABLES_SOURCE(USER_COLUMNS))
      console.log('\n▶ app: pikku db generate (against MariaDB)')
      const before = readdirSync(MIGRATIONS_DIR).length
      const result = spawnSync('node', [PIKKU, 'db', 'generate'], {
        cwd: here,
        encoding: 'utf8',
        env: { ...env, PIKKU_VERIFIER_MYSQL_URL: mariadbUrl },
      })
      const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
      process.stdout.write(output)
      check(
        result.status !== 0 &&
          output.includes(
            'MariaDB is not supported; use MySQL 8.0.16+ or Postgres'
          ),
        'a MariaDB server is refused with the one-sentence reason'
      )
      check(
        readdirSync(MIGRATIONS_DIR).length === before,
        'and nothing was written for it'
      )
    } finally {
      for (const f of moved) renameSync(join(aside, f), join(MIGRATIONS_DIR, f))
      rmSync(aside, { recursive: true, force: true })
    }
    rmSync(TABLES_TS, { force: true })
  }
}

await store.close()

if (failures > 0) {
  console.error(`\n✗ ${failures} assertion(s) failed on ${dialect}`)
  process.exit(1)
}
console.log(
  `\n✓ ${dialect}: schema sources, addon channel, migrate/check/baseline all verified`
)
