# @pikku/kysely-bun-sqlite

## 0.12.15

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- Updated dependencies [757c808]
- Updated dependencies [eeb87ec]
- Updated dependencies [c4b5307]
- Updated dependencies [d758611]
- Updated dependencies [13806d4]
- Updated dependencies [92388cb]
- Updated dependencies [c338992]
- Updated dependencies [f3e1500]
- Updated dependencies [05597fd]
- Updated dependencies [cb15d73]
  - @pikku/core@0.12.171
  - @pikku/kysely@0.13.52
  - @pikku/kysely-sqlite@0.12.22

## 0.12.14

### Patch Changes

- 4443455: Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
- Updated dependencies [b6537c1]
- Updated dependencies [1f7bcb9]
- Updated dependencies [aaa22ea]
- Updated dependencies [59a6219]
- Updated dependencies [e212b3e]
- Updated dependencies [5eb6060]
- Updated dependencies [4443455]
- Updated dependencies [659bddc]
- Updated dependencies [5612afc]
- Updated dependencies [d290fa8]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
  - @pikku/kysely@0.13.49
  - @pikku/kysely-sqlite@0.12.21

## 0.12.13

### Patch Changes

- 2702108: The test kit moved from `@pikku/core` to a new MIT-licensed package,
  `@pikku/test`. `defineServiceTests`, `defineQueueIdentityTransportTests`,
  `defineQueueTraceConformance`, `defineEventHubDeliveryBackendTests`,
  `RecordingTracer`, `decodeTraces`/`decodeLogs`/`decodeMetrics` and
  `clearPikkuRuntimeState` are imported from `@pikku/test`; `MemoryTelemetryStore`
  and `conformance` from `@pikku/test/telemetry-store`. Install it as a dev
  dependency. `@pikku/core` no longer exports `./testing` or
  `./telemetry-store/testing`, and keeps no code that imports `node:test`. The
  suites measure core with their own copies of the few internals they need, and
  core exports no private subpath for them.
- Updated dependencies [85c3ea6]
- Updated dependencies [960c49a]
- Updated dependencies [d285dfc]
- Updated dependencies [0ef7e53]
- Updated dependencies [b0527f3]
- Updated dependencies [9de0849]
- Updated dependencies [cb1693c]
- Updated dependencies [2702108]
- Updated dependencies [22c255f]
  - @pikku/core@0.12.165
  - @pikku/kysely@0.13.48
  - @pikku/kysely-sqlite@0.12.20

## 0.12.12

### Patch Changes

- 70ee10a: Kysely query spans. `@pikku/kysely` exports `traceDriver` / `traceDialect`, which wrap a driver so each statement is a `db.<operation>` client span, a child of the trace `currentTrace()` returns. A span carries `db.system`, `db.operation.name` and the first table (`db.collection.name`); `db.query.text` only with `recordSqlText` (placeholders, string literals masked, 1024 characters at most). Parameters are never read and a database error's message is dropped, only its class is recorded. With no current trace, no span is recorded. The sqlite, bun-sqlite, node-sqlite factories and `PikkuKysely` take `tracer`, `currentTrace` and `recordSqlText`.

  `@pikku/core`: `Tracer` gains an optional `runInSpan(span, fn)`; the function runner calls it around the middleware chain and the function when present, so a tracer that keeps the current span in an `AsyncLocalStorage` can answer `currentTrace`. A tracer whose `runInSpan` throws is disabled and the function still runs once.

  `collectTableNames` moved to `table-names.ts`, is exported, and no longer walks into parameter values.

- Updated dependencies [60f3aa7]
- Updated dependencies [70ee10a]
- Updated dependencies [42f4280]
- Updated dependencies [cedc84c]
- Updated dependencies [cedc84c]
- Updated dependencies [996d0af]
- Updated dependencies [de7d8cf]
  - @pikku/core@0.12.156
  - @pikku/kysely@0.13.43
  - @pikku/kysely-sqlite@0.12.19

## 0.12.11

### Patch Changes

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

- Updated dependencies [3a9c9d8]
- Updated dependencies [dc952a8]
- Updated dependencies [7e44a0c]
- Updated dependencies [8ec91f0]
- Updated dependencies [ffbe1a2]
- Updated dependencies [9999ec1]
- Updated dependencies [228faad]
- Updated dependencies [84de1eb]
- Updated dependencies [e659614]
- Updated dependencies [6c79f8d]
- Updated dependencies [fa308d4]
- Updated dependencies [0a4676a]
- Updated dependencies [dfc5bb7]
- Updated dependencies [674af8a]
- Updated dependencies [135811c]
- Updated dependencies [2e05e48]
- Updated dependencies [19895c4]
- Updated dependencies [a88391a]
- Updated dependencies [3df9013]
  - @pikku/core@0.12.144
  - @pikku/kysely@0.13.39
  - @pikku/kysely-sqlite@0.12.18

## 0.12.10

### Patch Changes

- 1fe79bc: A standalone build of a SQLite app now ships its `db.sqliteExtensions` (sqlite-vec's vec0 by default) inside the artifact, so a migration or query that uses them works in production the way it does under `pikku dev`. The node bundle loads them from `sqlite-extensions/` beside itself; a compiled bun binary embeds them and writes them out under `$PIKKU_DATA_DIR/.pikku-sqlite-extensions/` on start. The libraries are the build machine's, so an extension that cannot be resolved there fails the build; `[]` builds without them.

  `createNodeSqliteKysely` and `createBunSqliteKysely` take an `extensions` list of library paths to load into the connection.

- Updated dependencies [1394385]
- Updated dependencies [7740547]
  - @pikku/core@0.12.124
  - @pikku/kysely-sqlite@0.12.15

## 0.12.9

### Patch Changes

- 1ab831e: Add `openBunSqliteDatabase`, which opens a `bun:sqlite` database as the `SqliteDatabase` Kysely's `SqliteDialect` binds to.

  `createBunSqliteKysely` builds one Kysely over one database, so it cannot express several Kysely instances — differing only in their plugins — sharing a single underlying database. That combination is what lets a plugin-free instance (Better Auth needs unmangled column names) and a CamelCase one address the same tables, and until now an app that needed it had to reach for `better-sqlite3` instead.

  Under Bun that fallback is not survivable: `better-sqlite3` ships a Node-ABI addon which Bun cannot load, and rather than throwing it aborts the process with `NAPI FATAL ERROR: Error::New napi_get_last_error_info`. In a `pikku dev --watch` this killed the dev server after codegen but before it ever listened, with no error naming the driver.

- Updated dependencies [1ab831e]
  - @pikku/core@0.12.105

## 0.12.8

### Patch Changes

- 6ff72d3: Raise the supported Bun version to 1.4.

  `@pikku/bun-server` and `@pikku/kysely-bun-sqlite` now declare `engines.bun: >=1.4.0`
  and build against `@types/bun@^1.4.0`. `create-pikku` scaffolds
  `"packageManager": "bun@1.4.0"`, and the fabric `smoke`/`validate` commands default to
  and recommend the same version. CI pins `oven-sh/setup-bun` to 1.4.0 instead of
  tracking `latest`.

## 0.12.7

### Patch Changes

- 746ed6a: fix: one coercion plugin, not three

  The Kysely coercion plugin existed in three copies — the CLI's local database,
  `@pikku/kysely-node-sqlite` and `@pikku/kysely-bun-sqlite` — and all three had
  drifted apart. Only the CLI's resolved a column against the tables the query
  actually named, so two tables that disagree on the kind of a same-named column
  coerced correctly in local development and silently did not at runtime; only
  bun's dropped a genuinely ambiguous column instead of letting the last table
  processed win.

  The single implementation now lives in `@pikku/kysely`, which all three already
  depended on, and keeps both behaviours: table-qualified resolution first, an
  ambiguity-safe bare-name fallback second.

  `ColumnKind` — the value type of the generated `coercion.gen.ts` — is
  `'date' | 'bool' | 'json'`. The CLI's fourth member, `uuid`, was never a
  coercion kind: the codegen excludes it from the map by construction, because a
  UUID is a string in both Postgres and SQLite. It is now `AnnotationKind` in the
  CLI, the union a column may declare in `db/annotations.ts`, of which
  `ColumnKind` is the coercible subset.

  `@pikku/cli` also drops its unused dependency on the Node-only
  `@pikku/kysely-node-sqlite`.

- Updated dependencies [5a1a962]
- Updated dependencies [746ed6a]
  - @pikku/core@0.12.86
  - @pikku/kysely@0.13.18

## 0.12.6

### Patch Changes

- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
- Updated dependencies [7722ceb]
- Updated dependencies [375c1ff]
- Updated dependencies [02a70cd]
- Updated dependencies [aeef159]
- Updated dependencies [a281de6]
- Updated dependencies [266e3bc]
- Updated dependencies [02a70cd]
- Updated dependencies [786dae5]
- Updated dependencies [6eef0a0]
- Updated dependencies [3561d67]
- Updated dependencies [a91c433]
- Updated dependencies [02a70cd]
- Updated dependencies [9537f74]
- Updated dependencies [2b57ca8]
- Updated dependencies [266e3bc]
- Updated dependencies [9fce0f1]
- Updated dependencies [83683a0]
- Updated dependencies [456c88b]
- Updated dependencies [456c88b]
- Updated dependencies [c127273]
  - @pikku/core@0.12.85
  - @pikku/kysely@0.13.17
  - @pikku/kysely-sqlite@0.12.13

## 0.12.5

### Patch Changes

- 0686513: Declare `@pikku/core` as a peer dependency, matching `@pikku/kysely-sqlite`.

  The package depends on `@pikku/kysely-sqlite`, which requires `@pikku/core` as a
  peer, but never declared that requirement itself — so an install resolved
  without complaint and the missing peer only surfaced at runtime. It is now
  declared the same way its sibling declares it.

- Updated dependencies [7406bfe]
- Updated dependencies [6794681]
- Updated dependencies [a7fcd2e]
  - @pikku/core@0.12.84
  - @pikku/kysely@0.13.16
  - @pikku/kysely-sqlite@0.12.12

## 0.12.4

### Patch Changes

- fd9d834: Stop publishing internals that only their own package or file used. The declarations stay; only the entrypoint re-export is removed, so nothing that imported a name from where it is declared is affected.
- Updated dependencies [fd9d834]
  - @pikku/kysely@0.13.15
  - @pikku/kysely-sqlite@0.12.11

## 0.12.3

### Patch Changes

- 9d62571: Make user-defined SQL functions an explicit, checked capability of the SQLite drivers.

  `node:sqlite` can register scalar UDFs (`db.function()`); `bun:sqlite` cannot. Until now
  neither driver mentioned that, so an app that registered a UDF by reaching for the raw
  connection worked on Node and, on bun, failed as `no such function: …` from whichever
  query used it — typically one endpoint breaking in production while everything else
  looked healthy.

  Both drivers now export `registerSqliteFunctions(db, functions)` and accept a
  `functions` option on `createNodeSqliteKysely` / `createBunSqliteKysely`. The Node
  implementation registers them as deterministic; the bun implementation throws
  `SqliteFunctionsUnsupportedError` — exported from `@pikku/kysely-sqlite`, and naming
  every function requested — so the incompatibility surfaces at wiring time with a message
  saying what to do about it.

- Updated dependencies [cabd9dc]
- Updated dependencies [9d62571]
  - @pikku/kysely@0.13.8
  - @pikku/kysely-sqlite@0.12.10

## 0.12.2

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

- Updated dependencies [241e6cf]
- Updated dependencies [41ce2cb]
  - @pikku/kysely@0.13.0
  - @pikku/kysely-sqlite@0.12.7

## 0.12.1

### Patch Changes

- d5c3c85: feat: bun first-class support — new `@pikku/bun-server` runtime and `@pikku/kysely-bun-sqlite` dialect, bun template, CI matrix with `package-manager: [yarn, bun]`, and bun verifier.
- Updated dependencies [92cd5b1]
  - @pikku/kysely@0.12.17
