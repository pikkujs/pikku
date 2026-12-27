---
'@pikku/addon-admin': patch
'@pikku/better-auth': patch
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/test': patch
---

An administrator can see which time series an app holds. `admin:timeSeriesListScopes`, `admin:timeSeriesOverview` and `admin:timeSeriesReadings` are new, read-only and gated by the new `admin:timeSeries:read` scope. An app that records nothing gets no table for it.

A `TimeSeriesService` may now offer `catalog`, which lists the names, scopes and series that hold readings. The memory and Kysely providers do. `catalog` can no longer be the name of a definition.
