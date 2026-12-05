---
'@pikku/core': minor
'@pikku/cli': minor
'@pikku/skills': patch
---

Collections: every collection always has a created date and an updated date. `pikku db generate` adds `createdAt` and `updatedAt` columns (timestamp, not null, database default now) to each table that backs a collection, reusing a column the table already declares under any casing instead of adding a duplicate. An existing table gets an additive migration, and its rows are backfilled with the time of the migration. The generated create sets both, the generated update sets the updated date, and neither is in a collection's inputs. `describeCollections` offers them as read-only system fields (`system`, labelled "Created date" and "Updated date", plus a `timestamps` map on the collection), and every list can sort and filter by them without naming them. A `declareOnly` table and an addon's collections are not changed. On SQLite, which refuses a `CURRENT_TIMESTAMP` default on `ADD COLUMN`, `generate` now writes the migration time as a literal default for a column with a `now` default added to a table that exists (an insert that omits the column keeps that literal), where it used to write SQL that failed to apply. `@pikku/core/collections` exports `withCollectionTimestamps`, `findCollectionTimestamps`, `collectionStamps` and the system field labels.
