---
type: decision
title: A lease is taken by one guarded UPDATE
description: Acquire inserts the key's row already lapsed, takes it with a guarded UPDATE, and reads the row back, so new and existing keys take the same path on SQLite and Postgres
tags: [leases, kysely]
---

# A lease is taken by one guarded UPDATE

`acquire` is three statements, in an order that looks roundabout:

1. insert the key's row with `token = 0, expires_at = 0` — already lapsed —
   ignoring a conflict;
2. `UPDATE` it to this holder where it is this holder's or has lapsed, raising
   `token` unless this holder is re-acquiring a live lease;
3. read the row back and answer whether this holder now has it.

Inserting the row lapsed
means there is a single path to holding a key — the guarded update — whether the
key is new or not.

The row is read back instead of trusting the update's row count, because the
caller needs the token it now holds as well as the answer.

**What this rules out:** a dialect-specific upsert per database, and deciding
the outcome from `numUpdatedRows`.
