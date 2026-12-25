# Time series

A time series holds readings of one quantity, ordered by when they were taken.
A definition names the series and says whether each holds numbers or text.

```ts
// health.series.ts
import { defineTimeSeries } from '@pikku/core/time-series'

export const health = defineTimeSeries({
  name: 'health',
  series: {
    heartRate: { value: 'number', unit: 'bpm' },
    mood: { value: 'string' },
  },
})
```

Run `pikku`. The definition is then `timeSeries.health` in functions.

## Binding an authorised scope

Every read and write happens within a scope. Take it from the session or from
an ID the function has checked access to. A scope keeps data apart; it does no
authorisation of its own. Never pass through a scope a caller sent unchecked.

```ts
import { pikkuFunc } from '#pikku/function'
import { UnauthorizedError } from '#pikku/error'

export const recordHeartRate = pikkuFunc<{ bpm: number; id: string }, void>({
  func: async ({ timeSeries }, { bpm, id }, { session }) => {
    if (!session.userId) throw new UnauthorizedError('Missing owner')
    const { heartRate } = timeSeries.health.scope(session.userId)
    await heartRate.record(bpm, { id })
  },
})
```

`timeSeries.health.reader(scope)` gives only `latest`, `at`, `range` and
`aggregate`. Hand it to code that must not write. Outside a generated function
use `health.use(provider, scope)`.

## Writing

- `record(value, { at?, id? })` returns true when the reading was stored. `at`
  is milliseconds since 1970 and defaults to now.
- `recordMany([{ value, at, id? }])` returns how many were new. The whole batch
  is checked first and stored together or not at all.
- `id` identifies a retry. It is unique within a definition, scope and series.
  The first write wins, even if a later one carries another value or time.
  Without an `id` every call is a new reading, including two at the same time.
- Readings may arrive out of order.

Values are finite numbers or strings. `null`, `undefined`, `NaN` and the
infinities are refused.

## Reading

- `latest()` is the reading with the greatest time, or `undefined`.
- `at(time)` is the last reading taken at or before `time`.
- `range({ from, to, limit? })` includes `from`, excludes `to` and is ascending.
  It returns everything unless `limit` is given.
- `aggregate({ from, to, interval, aggregation })` returns `{ start, end, value }`
  per window. `aggregation` is `count`, `sum`, `avg`, `min` or `max`; text can
  only be counted.

Readings at the same time are ordered by `id`. An interval is milliseconds or
`'30s'`, `'15m'`, `'1h'`, `'1d'`; a day is 24 hours of UTC. Windows are aligned
to 1970-01-01T00:00Z. The first and last window count only readings inside
`[from, to)`, and empty windows are left out.

## Removing

`series.remove({ from?, to? })` removes the half-open range, or the whole series
with no bounds. `timeSeries.health.removeScope(scope)` removes every series of
that definition in the scope, including series since dropped from the
declaration. Both return the number removed.

## Providers

**Local default.** When a function uses `timeSeries`, a local project takes the
host's provider, else its open SQLite or PostgreSQL database, else memory.

**SQLite or PostgreSQL.** Run `pikku db generate` and `pikku db migrate` to
create `pikku_time_series`; boot fails with those instructions if it is missing.
No extension or extra server is needed. A custom host passes a Kysely
connection with `CamelCasePlugin`:

```ts
import { KyselyTimeSeriesService } from '@pikku/kysely'

const timeSeries = new KyselyTimeSeriesService(kysely)
await timeSeries.init()
```

Supply it as `timeSeries` in `pikkuPlatformServices`.

**Memory.** `new InMemoryTimeSeriesService()` from `@pikku/core/time-series`
forgets everything when the process exits.

**Your own.** Implement `TimeSeriesService` and run the shared suite against it.

```ts
import { defineServiceTests } from '@pikku/test'

defineServiceTests({
  name: 'mine',
  services: { timeSeriesService: async () => createEmptyProvider() },
})
```

PostgreSQL limits the size of an index entry, about 2700 bytes, so keep scopes
and ids short. A `sum` or `avg` of fractions can differ between providers in
the last digit.

## Addons

An addon declares its own series and uses `timeSeries` like an app does. The
app supplies the provider. Definitions with the same name share storage, so
name an addon's definition after the addon.

## Deployment selection

Read definitions by name, such as `timeSeries.health`. Selecting one at runtime
fails inspection with `PKU958`; add `dynamicServices: ['timeSeries']` to a
function that must. See `docs/graph.md` for the same rules in more detail.
