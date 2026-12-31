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
`[from, to)`, and empty windows are left out. `aggregate` refuses a first window starting below
`Number.MIN_SAFE_INTEGER`, so for "all time" use the earliest valid `Date`,
`-8.64e15`.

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
is for development and tests only. It loses all its data when the process
exits, so do not use it in production.

**Your own.** Implement `TimeSeriesService` and run the shared suite against it.
`catalog` is optional: it lists the names, scopes and series that hold readings,
for the admin functions below.

```ts
import { defineServiceTests } from '@pikku/test'

defineServiceTests({
  name: 'mine',
  services: { timeSeriesService: async () => createEmptyProvider() },
})
```

PostgreSQL limits the size of an index entry, about 2700 bytes, so keep scopes
and ids short.

## Looking at what is recorded

With `@pikku/addon-admin` wired, someone holding `admin:timeSeries:read` can call:

- `admin:timeSeriesListScopes({ name?, cursor?, limit? })` for the definitions
  and scopes that hold readings, a page at a time.
- `admin:timeSeriesOverview({ name, scope, from, to, points? })` for every series
  in one scope with its last reading and one value per window.
- `admin:timeSeriesReadings({ name, scope, series, from, to, limit? })` for the
  readings themselves.

They cross every scope and show the values, so grant them with care. Wiring the
addon does not create the table: an app that records nothing answers
`available: false`.

## Totals of fractions

A sum of floating point numbers depends on the order it adds them in, and
`sum` and `avg` can differ between providers by much more than the last digit.
Adding `1e16`, `1` and `-1e16` can give 0, 1 or 2. Store amounts that must add
up exactly as whole numbers, such as cents.

A `sum` or `avg` whose total is too large for a double throws `RangeError`. On
PostgreSQL the database itself refuses it, so inside a transaction of your own
that transaction is aborted and must be rolled back.

## Transactions

A provider built on your transaction writes inside it. Two transactions that
write several series in opposite orders can deadlock, so write series in one
order. Under `repeatable read` or `serializable`, a write that races another
on the same id can fail, and the caller has to retry the transaction.

## Addons

An addon declares its own series and uses `timeSeries` like an app does. It
sees only its own definitions. The app supplies the provider. With none, the
addon's other functions still work, and the first use of a series or provider
method throws `Named time series require a timeSeries service`.
An addon using `timeSeries` needs a service factory
for the app to be generated with the provider. Otherwise the host must supply it.
Definitions with the same name share storage, so name an addon's definition after
the addon.

## Deployment selection

Read definitions by name, such as `timeSeries.health`. Selecting one at runtime
fails inspection with `PKU958`; add `dynamicServices: ['timeSeries']` to a
function that must. See `docs/graph.md` for the same rules in more detail.
