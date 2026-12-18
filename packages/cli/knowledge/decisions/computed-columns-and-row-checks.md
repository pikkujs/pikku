---
type: decision
title: Computed columns are read-only and custom checks belong to the table
description: How db generate compares expressions and handles changes on populated tables
tags: cli, db, migrations
---

# Computed columns are read-only and custom checks belong to the table

Compare the formula and storage mode reported by the scratch database with
the schema built by replaying migrations. A new required computed column can
derive a value for existing rows. Changing a formula, storage mode or ordinary
column into a generated column requires a manual migration to avoid discarding
data. Generated fields stay in reads and are excluded from writes.

MySQL requires a table constraint when a predicate uses multiple columns.
Emit both column callbacks and named row predicates as table constraints,
then compare them once per table after adding columns. Reuse the migration
probes that check existing rows before tightening a bound.

The add-on contract is JSON. Refuse expression callbacks during export because
JSON serialization would silently remove them.
