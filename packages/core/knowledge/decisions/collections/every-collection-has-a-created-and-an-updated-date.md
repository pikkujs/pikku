---
type: decision
title: Every collection has a created and an updated date, and it is not opt-in
description: The CLI adds created-at and updated-at columns to each collection table, the generated writes stamp them, and a caller never writes them
tags: [collections, tables, migrations]
---

# Every collection has a created and an updated date, and it is not opt-in

A table that backs a collection (a key of `db/collections.ts` that names a table
of `db/tables.ts`) always has a created date and an updated date. There is no
setting to turn them off, so a screen can rely on them for "newest first", "last
updated" and review lists.

- `loadTableDeclaration` runs `withCollectionTimestamps` over the declaration
  before it is parsed, so `pikku db generate` sees `createdAt` and `updatedAt`:
  `timestamp`, `required`, `default: { now: true }`, and `onUpdate: { now: true }`
  on the updated one. On an existing table that is an ordinary additive migration.
- A column the table already declares under any casing (`createdAt`, `created_at`,
  `CreatedAt`) is reused exactly as declared, never duplicated and never altered:
  `generate` cannot change an existing column. Its type must be a timestamp (or
  text, as the version column always could be).
- The generated create calls `collectionStamps(columns, 'create')` and the update
  `collectionStamps(columns, 'update')`. They take the same ISO instant, so a
  created record's two dates match and the updated date is what an edit compares
  for `expectedUpdatedAt`. A caller's input never names either: an `edit` entry
  for one is dropped, and the strict input schemas refuse the key.
- `describeCollections` offers both as read-only fields with `system` set, labelled
  "Created date" and "Updated date", and `list.sort` and `list.filter` include them
  without the declaration naming them.

Not covered: a `declareOnly` table (migrations create it, so nothing can add a
column; it has the dates only if it declares them) and an addon's collections
(the addon's handlers write its tables; only an `updatedAt` column it has is the
version). A package that exports `./collections` is an addon for this purpose.

On SQLite, `ADD COLUMN` refuses a `CURRENT_TIMESTAMP` default. For a table that
exists, `generate` writes the time of the migration as a literal default, which
backfills the rows the table has, and the drift check accepts that literal as what
a `now` default becomes there. An insert that omits the column later gets that same
stale default, so only the generated writes (which always stamp) and a table created
from scratch have the live one. Postgres takes `now()` and backfills with it.

The helpers live in `@pikku/core/collections` and are pure: the generated code
imports `collectionStamps` instead of writing the logic out per collection.

The SQLite literal is written in the same ISO form the generated writes stamp, so
backfilled and new rows sort alike. A table that already has a column named like a
date but not typed as a timestamp or text is refused by the build, and an `edit`
entry for either date is dropped.

Date detection is one implementation, in `@pikku/core/collections`
(`collectionTimestampKind`, `holdsCollectionTimestamp`, `sqliteBackfillDefault`,
`isSqliteBackfillDefault`); the CLI calls it and keeps no copy. The sqlite literal
default and the drift tolerance for it apply only to the date columns of a
collection table, never to another column that defaults to now. A table that
spells a date column `created_at` keeps it, and `createdAt` in a list names it.
A date-named column that cannot hold a date (an integer, a short string) is a
build error from `db generate` and from the collections build, naming the column.
