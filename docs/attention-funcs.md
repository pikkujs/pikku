# Attention funcs

An attention func says whether one widget of an addon's arranged screens needs a look right now. A host reads the stored answers of many widgets and lists the ones that do, without opening any screen.

```typescript
// src/health/health.attention.ts
import { pikkuAttentionFunc } from '#pikku/addon/attention'

export const healthAttention = pikkuAttentionFunc({
  widget: 'health.verdict',
  every: '1m',
  func: async (services, { projectKey }, wire) => {
    return { score: 0.7, reason: 'Three requests failed', impact: 3 }
  },
})
```

## Declaring one

| Field    | Meaning                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------- |
| `widget` | `<screen>.<slot>`: the id of one of the plugin's own arranged screens and one of its slots. A string literal. |
| `every`  | How old the stored result may get: whole minutes, hours or days (`1m`, `15m`, `2h`, `1d`). A string literal.  |
| `func`   | A normal Pikku function body `(services, data, wire)`. `data` is `{ projectKey }`.                            |

Declare it in a `*.attention.ts` file. `pikku all` finds every `pikkuAttentionFunc` there and refuses the build, naming the plugin, when a `widget` is not one of its own arranged screens' slots, when two funcs name one widget, or when `every` is not whole minutes, hours or days.

## What it returns

Nothing when all is fine. Otherwise an `AttentionScore`:

```typescript
type AttentionScore = {
  score: number // 0 is fine, 1 is on fire; comparable across funcs and addons
  verdict?: unknown // the card data the widget's own screen produces for the same facts
  reason?: string // one plain sentence for why
  impact?: number // how many things are affected
  since?: string // when it started, an ISO time
}
```

A score outside 0 to 1 is a failure of the run, not a stored result.

## How it runs

Set `scaffold.attention: true` in the app's `pikku.config.json`. Without it nothing is scheduled, and `pikku all` warns when attention funcs would never run. It is an app setting: an addon only declares attention funcs, and may not turn a scaffold on.

The app gets one scheduled task, `pikkuAttentionRefresh`, every minute, for its own funcs and those of its addons. On each tick, a widget is checked for a project that has asked for it when the stored result is older than the func's `every`, or there is none. A check still running is not started again by a later tick, in the same process. A timeout stops the waiting, not the func: the abort does not cross `rpc.invoke`. So a func that never returns is not checked again for that project until the process restarts.

Each check is plain function calls, not a workflow, so it leaves no run history: the func runs once and the result is stored. A check that throws or overruns its time is stored as `failed` with the error, so a host can say "couldn't check" instead of hiding the widget. The next due tick is the retry.

Every run is stored per project and widget with the time it finished:

```typescript
type AttentionResult = {
  projectKey: string
  widget: string
  status: 'attention' | 'quiet' | 'failed'
  score?: AttentionScore
  error?: string
  updatedAt: Date
}
```

Results live in the `attentionResults` singleton service (`AttentionResultStore`). With none provided, an in-process store is used, which keeps results until the process ends.

A host keeps results in its own database by implementing the interface as that service:

```typescript
interface AttentionResultStore {
  put(result: AttentionResult): Promise<void>
  get(projectKey: string, widget: string): Promise<AttentionResult | undefined>
  /** Latest run of every widget that has stored one for the project. */
  list(projectKey: string): Promise<AttentionResult[]>
  /** Projects the timer refreshes for this widget. */
  projectKeys(widget: string): Promise<string[]>
  /** Marks a project as wanting the widget kept fresh, before its first run. */
  watch(projectKey: string, widget: string): Promise<void>
}
```

`updatedAt` on each result is how fresh it is.

With more than one instance or worker, results have to be shared. `@pikku/kysely` has `KyselyAttentionResultStore` (the `pikku_attention` table, written into migrations when `attentionResults` is used), which `pikku dev` and `pikku serve` provide when the project has a database. They do not provide a `leaseService`; give one yourself, such as `KyselyLeaseService`, so two instances' timers do not check the same project and widget at once, unless a check outlives its lease (its timeout plus 30 seconds):

```typescript
attentionResults: new KyselyAttentionResultStore(kysely),
leaseService: new KyselyLeaseService(kysely),
```

The timer and `refreshAttention` run each func with `rpc.invoke`, so on one server or many, a func is deployed, bound and given its services like any other function.

A deploy of more than one unit can put an app's own attention func in a unit of its own. The inspector marks it `remote`, and the app needs `scaffold.meshRpc` so that unit serves the call. An addon's funcs are bundled with the timer.

The timer has no session. An addon wired with `auth: true` needs one for every call, so its attention funcs are stored `failed` from the timer, as is any func that invokes a function requiring a session.

## Reading and refreshing

The same `scaffold.attention` generates both as exposed functions the host calls. They need a session. `widget` is typed, and validated, as the ids declared by the app and its addons:

- `getAttention({ projectKey, widget })` returns the latest stored `AttentionResult`, or `null` when the widget has never run. It checks nothing.
- `refreshAttention({ projectKey, widget })` checks the widget now and returns what it stored. This is what asks for a project: the timer keeps it fresh from then on.

`@pikku/core/attention-func` exports `getAttention`, `refreshAttention` and `refreshDueAttention` for code that calls them directly. A check runs with the app's services (config, database, logger).

## Tuning

A check on the timer is cut off if it hangs, and only a few run at once across the process. Neither applies to `refreshAttention`: it waits for the func, and takes no slot or lease. None of that is fixed in code: set these variables, set `config.attention`, or leave them for the defaults. The order is variable, then `config.attention`, then default; a blank or out-of-range value counts as unset. `scaffold.attention` declares the variables, so they are listed in Studio and validated.

| Variable                        | Default  | What it does                                                                     |
| ------------------------------- | -------- | -------------------------------------------------------------------------------- |
| `ATTENTION_CHECK_TIMEOUT_MS`    | `300000` | Most one check may take. It also stops at the func's `every` if that is shorter. |
| `ATTENTION_REFRESH_CONCURRENCY` | `4`      | Checks the timer runs at once.                                                   |

One func can override the timeout in its declaration with `timeout` (milliseconds); the declaration wins over the variable.
