---
"@pikku/core": patch
"@pikku/kysely": patch
"@pikku/cli": patch
"@pikku/skills": patch
---

Declare read-only computed columns in app tables on SQLite, PostgreSQL and MySQL. PostgreSQL and MySQL also support column and table check predicates with generated migrations.

For complex formulas, declare `computed: true` and create the generated column in an app migration. SQL collection apps must install `@pikku/kysely` and run `pikku all` after upgrading. The collection SQL helpers moved from `@pikku/core/collections/sql` to `@pikku/kysely/collections`.
