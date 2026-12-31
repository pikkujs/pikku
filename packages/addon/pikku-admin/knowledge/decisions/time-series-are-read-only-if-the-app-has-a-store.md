---
type: decision
title: Time series are read only if the app has a store
description: services.ts takes timeSeries from the rest of the host's services instead of naming it, so wiring admin never makes an app create the time series table
tags: admin, time-series, services
---

# Time series are read only if the app has a store

`timeSeriesListScopes`, `timeSeriesOverview` and `timeSeriesReadings` read the
app's `timeSeries` provider. `services.ts` forwards it as
`ifPresent.timeSeries`, where `ifPresent` is the rest element of the host's
services.

**Why not name it like the others.** Every service named in that parameter is
published as something the app has to supply. An app that wires admin and records
nothing would then be generated with a `KyselyTimeSeriesService`, whose `init()`
refuses to boot without the `pikku_time_series` table. The inspectors skip a rest
element, and the host hands over all its services at run time, so an app with a
store is read and an app without one is left alone. The `admin-content` verifier
holds both.

**Relationships are the same.** `graphListRelations` and `graphEdges` read the
app's `graph` provider through `ifPresent.graph`, for the same reason: naming it
would make every app that wires admin create the two graph tables.

**Rate limits too.** `getRateLimitRefusals` reads `ifPresent.rateLimitService`.
Naming it would have every app that wires admin supply one.

**When there is nothing to read.** `available: false` means the app has no store.
`listable: false` means it has one that does not implement `catalog`. An empty
list means nothing has been recorded.

**Why a scope of its own.** Readings can be personal, such as a heart rate, and
these functions cross every scope. `admin:timeSeries:read` is the only grant that
opens them. Who is linked to whom is personal too, hence `admin:graph:read`.

**What this rules out:** naming `timeSeries` or `graph` in the parameter to tidy it up.
