---
type: decision
title: A build carries what it declares, not how to work it out
description: The declared schema is worked out at build time and planned with at run time, by the one planner in @pikku/kysely/update
tags: db, migrations, deploy
---

# A build carries what it declares, not how to work it out

`db update` has two halves. Working out what a project declares needs the project: its `db/tables.ts`, its Better Auth config, the services the inspector sees, and a throwaway database to apply them to. Comparing that with a database and changing it needs only the database.

So `declareSchema` in the CLI does the first half when a standalone is built and writes a `DeclaredSchema` as JSON, and `updateFromDeclaredSchema` does the second on the machine that runs it. Shipping the first half too would mean shipping the inspector and PGlite. Shipping SQL would mean a file for every step from every older version.

The planner lives here and not in the CLI, because a binary cannot carry the CLI. It is a subpath, `@pikku/kysely/update`, because it needs the migrator and the file system, which the services exported from the root must not pull into a Worker.

Which Postgres schema the tables belong in is only known on that machine, so the SQL is written for `SCHEMA_PLACEHOLDER` and the name is put in when it is read.

The tests of `pikku db update` run twice, the second time through the JSON (`update-database-from-build.test.ts`), so the two cannot drift apart.

**Gotcha:** the build has no database to read, so a foreign key to a table that only a migration file creates takes its type from replaying the files the project still has. With neither, the build says it cannot answer `db update` and the command repeats why.
