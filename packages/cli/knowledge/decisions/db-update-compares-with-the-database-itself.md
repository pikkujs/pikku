---
type: decision
title: pikku db update compares with the database itself and writes no files
description: pikku db update plans against the configured database inside one transaction and records the SQL in sql_migrations
tags: cli, db, migrations, safety
---

# pikku db update compares with the database itself and writes no files

`db generate` knows a database only by replaying its migration files. An app that people download runs against databases nobody at the project has seen, so shipping files means shipping every step from every older version. `pikku db update` plans against the configured database instead.

It is the same planner, in `@pikku/kysely/update`. It plans against a `PlanTarget`: the CLI's is a replay of the files, and `liveTarget` is the configured database, and each source is applied as it is planned, because a later source compares with what an earlier one created. All of it is one transaction, committed only when nothing was refused and no unapproved drop came up. Postgres takes an advisory lock, SQLite `BEGIN IMMEDIATE`, so two starts cannot both apply.

The SQL is kept in a `sql` column of `sql_migrations`. It is not a log: the `-- pikku:tables` and check markers in it are what says a table was once declared, and only those are ever dropped. Only the last tables marker counts, and one is written when the names change even if nothing else does: a name let go of may later be a table a person made. The names have no `.sql` ending, which is how `assertNoDrift` in `@pikku/migrator-sql` knows not to look for a file.

**Gotcha:** the runtime's tables depend on the services the inspector sees, so the command needs a finished `pikku all`. With half a `.pikku` folder one app got 112 of its 124 tables; the next run adds the rest.

**Gotcha:** SQLite cannot add a column with a computed default to a table with rows. A runtime table that gains such a date gets the update's time as its default, and an insert trigger that puts the real one in for rows that leave the column out.

**Renames:** comparing the start with the end cannot tell a rename from a drop and a new table, so the declaration has to say it. A list in `renamedFrom` means "all the names there ever were": whichever one the database holds is renamed, and none means new. A single name makes no such claim, so a run that finds neither name and would drop something is refused instead of asking for approval to lose rows that may only have to move.
