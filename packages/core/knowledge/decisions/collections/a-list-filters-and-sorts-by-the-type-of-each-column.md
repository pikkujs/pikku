---
type: decision
title: A list filters and sorts by the type of each column, on every readable column by default
description: list.filter and list.sort are true or a list and default to every readable column except personal data and secrets, the operators come from the column's type, and a list row holds every readable column
tags: [collections, list, filter, sort]
---

# A list filters and sorts by the type of each column, on every readable column by default

Every readable column of the table is filterable and sortable by default (text, number, money, date, timestamp, yes/no, choice, relation; a long text,
rich text and a picture only for `isEmpty`; a long text sorts like any text,
rich text and a picture do not sort). `pii` and secret, hashed,
sealed and json columns are never filterable, sortable or in a row, and naming
one in `list.filter`, `list.sort` or `list.initialSort` fails the build.
`list.filter` and `list.sort` are `true` (or left out) for every such column,
or a list of columns, which is then all that may be filtered or sorted, plus
the system dates `createdAt` and `updatedAt`, which are always filterable and
sortable (see every-collection-has-a-created-and-an-updated-date). A
`false` is refused with a message pointing to `true` or a list; `[]` allows
none, dates included. An addon's own collection is not defaulted: it must name its columns,
`true` is a build error there, and left out means none. A relation column
sorts by the title of the record it links, so when that title is `pii` or
secret the column is left out of the default sort and naming it in
`list.sort` or `list.initialSort` fails the build; a filter compares the key
and is not affected. `list.search` may not name a `pii` column either. The
rules live in core (`collectionListSettings`); the CLI reports its problems.
No other collection is
left out, whatever it says about public images: every generated collection
function needs a signed-in session, so withholding filters protected nothing
and left a screen's Filter panel empty.

`list.initialSort` is the order a list opens in when a request gives no
sort: at most 2 entries, each a column or `{ column, direction: 'asc' | 'desc' }`
(ascending by default), each a column `list.sort` allows. It is how a list
opens newest first (`{ column: 'createdAt', direction: 'desc' }`). The
generated list function reads `input.sort ?? INITIAL_SORT` with `??`, so a
request that sends `sort: []` asks for no sort at all and gets primary-key
order. An addon's collection refuses `list.initialSort` at build time: its
handlers set their own order, and `describeCollections` reports an empty
`initialSort` for it.

The operators come from the column's type: `equals`, `not`, `in`, `notIn`,
`isEmpty` everywhere (not on the primary key); `gt`, `gte`, `lt`, `lte` and
`between` on numbers and times; `contains` on text, email and url;
`startsWith` on text. `not` and `notIn` keep a row with no value, and `isEmpty`
is a missing value, and an empty text too. An addon's handlers keep the
operators they were written for. At each leaf, `collectionBasicFilterTree`
checks both the operators declared on the column and the six supported by
addon handlers (`equals`, `in`, `gt`, `gte`, `lt` and `lte`). A nested group
cannot pass a full-list operator such as `between` to a basic handler.

A filter is one tree over one table's columns:

```ts
type ItemFilter =
  | {
      price?: { gt?: number }
      status?: { in?: string[] } /* …every filterable column */
    }
  | { and: ItemFilter[] }
  | { or: ItemFilter[] }
  | { not: ItemFilter }
```

An object of columns holds every operator named in it; `and`, `or` and `not` are
the only groups. A group is an object of that one key (mixing it with a column
is refused) and an empty `and` or `or` is refused. A bare array is not a filter:
one form is simpler than two, and `{ and: [...] }` says the same. There is no
filtering across tables and no comparing one column with another. Core
(`collectionFilterTree`) checks what a caller sent as untrusted input: a column
must be one the list allows, an operator one that column has, a value of the
column's type, and nothing else (`$where` is a key that is no column). The caps
are 3 levels of groups, 20 conditions, 100 values and 200 characters in a
text. A column named `and`, `or` or `not` cannot be filterable (the build says
so), since the key would be a group. `not` is the true complement: SQL leaves a
comparison on a missing value neither true nor false, so the compiler negates
`coalesce(child, false)`, and a row with no value is what `not` brings back.

The SQL is built only with Kysely's expression builder (`eb.and`, `eb.or`,
`eb.not`, `eb(ref, op, value)`) plus the fixed fragments for the text
cast, the `like` escape and the case-insensitive compare; no SQL text is made
from input and every value is a bound parameter. `collectionWhere` only adds a
`where` to the select it is given. An addon's handler gets the same tree as
`query.filter`, with its operators restricted to the ones it was written for.

The input schema refers to itself, so it is a zod with getters and an `id`
(`.meta({ id: 'CollectionItemFilter' })`) and its JSON schema is a `$ref` into
`$defs`; both schema services (ajv, cfworker) validate it, and an unknown column
at any depth is refused. The client type is a named recursive alias,
`CollectionItemFilter`, not an unrolled one: `zodToTypeText` in inspector-go
prints a schema that refers to itself and has an `id` as that name and the
converter declares it as a type, where it used to print `any`. Unrolling to
depth 3 was measured and rejected (256 KB and a silent `any` at the bottom). For
the 14-column test collection the alias is 4.2 KB, the list input is 327 bytes of
type text and its JSON schema 10.9 KB.

A row holds every readable column, so a screen can show one the author left out
of `list.columns`; `list.columns` is only what is shown by default, and
`list.available` names what a row holds. A description names each field's
`filterable` operators and `sortable`, and `system` lists the reference number
and the `createdAt` and `updatedAt` columns a table has.

Text sorts without regard to case and with numbers inside it by value. SQLite
builds a key by a recursive query that pads each run of digits, Postgres by a
regular expression (no ICU collation is needed), any other engine by length
then text. A number or a time sorts by value, a missing value comes last in
both directions, a relation sorts by the title of the record it links, and the
primary key breaks every tie.

A list answers `{ rows, nextCursor, totalCount }`, the count being the rows
that match the filter and search, whatever the page. The cursor is an offset
into the same query, so a screen that changes the filter or sort starts over.

## Where the logic lives

The logic is in `@pikku/core/collections` as typed, tested code, and the
generated runtime file imports it: the filter operators, a filter checked and
normalised into a tree of conditions, the time form, the page, the operators of a column
by its type, and the defaults of `list.filter` and `list.sort`
(`filters.ts`). The SQL for a filter tree and the sort (`collectionWhere`,
`collectionSort`, the natural-order key per engine) is in
`@pikku/kysely/collections`, which owns the SQL dependency. After upgrading, run `pikku all` to refresh generated imports. What the CLI still
generates is data and glue: the zod schemas and types of each collection, the
kinds of its columns, and the sort spec (a column's kind, and for a relation the
table, key and title to sort by). The helpers throw core's own error classes:
the `#pikku/error` leaf of a project re-exports `@pikku/core/errors` as it is,
so they are the classes the project answers with.
