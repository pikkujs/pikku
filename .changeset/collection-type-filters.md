---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

Collections: a list filters and sorts by the type of each column. New filter operators `contains` (text, email, url; at most 200 characters, with `%`, `_` and the escape character taken as plain text), `startsWith` (text), `isEmpty` (a missing value, and an empty text), `between` (inclusive, either order), `not` and `notIn` (both keep a row with no value); `in` and `notIn` take up to 100 values, a filter up to 20 leaves and a sort up to 2 columns. `list.filter` and `list.sort` now default to every readable column that has behaviour (a long text, rich text and a picture only filter by `isEmpty`; a long text sorts like any text, rich text and a picture do not sort), never a `pii`, secret, hashed, sealed or json column, which also fail the build when named; `false` turns one off and a list restricts it. A collection with `publicRead` is defaulted like any other (it only makes image links lasting; every generated function needs a signed-in session). An addon's collection is not defaulted, and an addon's handlers keep the operators they know. `list.filter` and `list.sort` may name any column a row holds, not only those in `list.columns`.

A list row carries every readable, non-secret, non-`pii` column, so an existing app's list responses and generated list schemas gain fields; `list.columns` stays the set shown by default. `describeCollections` is additive: `list.available`, per field `filterable` (operator names) and `sortable`, and `system` (the primary key as 'Reference number' and `createdAt` / `updatedAt` columns of a timestamp type).

Text sorts without regard to case, with numbers inside it by value ("Lesson 2" before "Lesson 10"), a number or time by value, a missing value last in both directions, a relation by the title of the record it links, and the primary key last. SQLite builds the key with a recursive query, Postgres with a regular expression (no ICU collation needed), other engines by length then text.

The generated list functions also answer `totalCount` (the rows matching the filter and search, whatever the page), so their output is the shape of `ListOutput` that the generated infinite-query hook detects. `nextCursor` stays an offset into the same query. An addon's list may leave `totalCount` out.

The filter, sort and page logic is no longer written into each project's `collection-runtime.gen.ts`: `@pikku/core/collections` now exports `collectionConditions`, `collectionFilterOperators`, `collectionListDefaults`, `collectionPage` and the other helpers, and the new `@pikku/core/collections/sql` entry exports the Kysely SQL for a filter and a sort (`collectionFilter`, `collectionSort`). `kysely` is an optional peer dependency of `@pikku/core`, needed only for that entry. The generated runtime re-exports them, so generated functions are unchanged.
