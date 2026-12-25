---
type: decision
title: There is no GreptimeDB time series provider
description: GreptimeDB keeps the last row per primary key and timestamp, or every row with no deletion, and the contract needs neither
tags: core, time-series, greptimedb
---

# There is no GreptimeDB time series provider

Assessed against the GreptimeDB documentation on 2026-12-25. Nothing here was
run against a server.

A table deduplicates rows by primary key (the tags) and time index, keeping the
last one ([CREATE](https://docs.greptime.com/reference/sql/create/),
[data model](https://docs.greptime.com/user-guide/concepts/data-model/)).

| Contract point                       | Mapping                                                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| definition, scope, series            | tags in the primary key                                                                                                                       |
| `at`                                 | `TIMESTAMP(3)` time index                                                                                                                     |
| number and text values               | two nullable field columns                                                                                                                    |
| distinct readings at one time        | lost unless `id` is also a tag                                                                                                                |
| first write of an id wins            | no: deduplication keeps the last row, and only for the same timestamp, so a retry with a new time is a second row                             |
| `latest`, `at`, `range`              | `ORDER BY at, id`; byte order of ids not verified                                                                                             |
| windows                              | [`date_bin`](https://docs.greptime.com/reference/sql/functions/df-functions) with its epoch default origin; flooring before 1970 not verified |
| removal                              | [`DELETE`](https://docs.greptime.com/reference/sql/delete), only on deduplicating tables                                                      |
| atomic batch, returned new-row count | not verified                                                                                                                                  |

An `id` tag keeps readings apart but has one value per row, far past the low
cardinality the
[schema guide](https://docs.greptime.com/user-guide/deployments-administration/performance-tuning/design-table/)
recommends for keys. `append_mode` keeps every row, so retries duplicate and
`remove` is impossible: append-only tables have no deletion.

A provider would need a second store to decide which ids are new, and that
store would already hold the series. Revisit it for telemetry-shaped data that
needs neither retry ids nor removal, which is a different contract.
