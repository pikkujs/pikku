---
type: decision
title: A time series reading occupies one row
description: The primary key holds the retry id, a second index holds the reading order, and ids are stored as octal digits so no collation can reorder them
tags: [time-series, kysely]
---

# A time series reading occupies one row

`(name, scope, series, id)` is the primary key, so the database decides which
of two concurrent retries is new and `ON CONFLICT DO NOTHING` counts it. The
index `(name, scope, series, at, id)` serves latest, at and range on both
engines with no extension.

An id is stored as three octal digits per UTF-8 byte. The digits sort as the
bytes do under any collation, which `COLLATE "C"` would only do on PostgreSQL,
and `SerializePlugin` cannot mistake them for a date or JSON. Scopes, names and
text values are JSON strings for the same second reason.

Numbers and text have a column each so the database can total numbers. Numbers
are `double precision`; `real` is four bytes on PostgreSQL.

Batches are inserted in id order so two overlapping ones take row locks in the
same order and cannot deadlock. Chunks share one transaction, or the caller's.

Every column a read returns is renamed. `CoercionPlugin` converts any result
column whose name an app table uses, so `id`, `at` or `result` would be
rewritten by a schema that knows nothing about this one.

`avg` is a sum divided afterwards, because PostgreSQL's `avg` overflows on
values whose total it can hold.
