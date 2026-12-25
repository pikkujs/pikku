# Checks

A check says something about a project has to make sense, and `pikku validate` runs it. `pikku all` makes sure the project compiles; a check is the layer above.

```typescript
// src/payments/webhook.check.ts
import { pikkuCheck } from '#pikku/check'

export const webhookWired = pikkuCheck({
  title: 'Subscriptions hear about cancellations',
  func: async ({ meta }, { release }, { report }) => {
    const [seller] = meta.usersOf('stripe:createSubscription')
    if (!seller) return
    if (meta.usersOf('stripe:webhook').some((user) => user.kind === 'http'))
      return

    report.warn('webhook-missing', {
      message: `${seller.name} sells subscriptions, but nothing hears when one is cancelled`,
      fix: 'Wire stripe:webhook to a POST route',
    })
  },
})
```

Export it from a `*.check.ts` file, as `export const name = pikkuCheck({ … })` with a plain string for the `title`. `pikku all` lists the checks it finds in `.pikku/check/pikku-checks-meta.gen.json`, so run it after adding one. Nothing the app loads names a check, so none is deployed.

An add-on's checks are not run yet, in the add-on or in the apps that install it.

`runValidate` from `@pikku/cli/validate` runs a project's own checks only with `ownChecks: true`, because that imports the project's code into the calling process.

If one file can answer the question, write a lint rule instead.

## What it is given

| Argument | Holds                                                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| services | `meta`, `files`, `config` (the project's `pikku.config.json`) and `logger`. None of the app's own: nothing is running. |
| data     | `release`, set only when the run decides whether the project can ship (`--strict`, or a deploy)                        |
| wire     | `report.error`, `report.warn` and `report.info`. Only an error fails the run.                                          |

`meta` is everything Pikku generated: `functions`, `http`, `workflows`, `agents`, `secrets` and so on. It is loaded once for all checks and frozen. `meta.usersOf(id)` lists what uses a function: its routes, channels, schedules, queues, workflow steps, agents and the functions that call it. What an installed add-on does inside its own package is not included, nor is a client calling an exposed function by name, so "nothing uses it" is only certain for a function that is not exposed.

`files` reads the project's files, each of them once: `exists`, `read` and `find`.

## Error, warning or nothing

- The project uses X, and X cannot work without Y: an error.
- Probably a mistake, but there are good reasons to do it: a warning.
- The project does not say: report nothing.

A check that throws, cannot be loaded or takes over two minutes is an error too, so it never looks like one that passed.

An app turns a problem off, or changes its severity, by its id:

```json
{ "validate": { "rules": { "webhook-missing": "off" } } }
```

## Testing one

Hand it a made-up `meta`, with only what it reads:

```typescript
import { projectMeta, runCheck } from '#pikku/check'
import { paymentsAreHeard } from './payments.check.js'

const found = await runCheck(paymentsAreHeard, {
  meta: projectMeta({
    functions: { buy: { invokes: ['stripe:paymentIntentCreate'] } },
  }),
  files: {
    root: '',
    exists: () => false,
    read: async () => undefined,
    find: async () => [],
  },
  config: {},
  logger: console,
})
```
