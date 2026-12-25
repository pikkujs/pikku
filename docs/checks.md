# Checks

A check says something about a project has to make sense, and `pikku validate` runs it. `pikku all` makes sure the project compiles; a check is the layer above.

```typescript
// src/payments/stripe-webhook-route.check.ts
import { pikkuCheck } from '#pikku/check'

export const requireStripeWebhookRoute = pikkuCheck({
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

`pikku validate` fails when the last `pikku all` did not finish, or when a check is declared that the list does not have. Either way it would otherwise pass without running what you expect.

Name the export as you would a lint rule (`requireStripeWebhookRoute`). The `title` is the English.

If one file can answer the question, write a lint rule instead.

## Lint

`pikku lint` checks that `bun lint` is set up with the rules Pikku requires, then runs it over every app project of the project you are in (the nearest `pikku.config.json`, or else the workspace). `pikku ci` has it as its own stage. `pikku validate` runs it only when it guards a release (`--strict` or `--deployTarget`).

## What `pikku all` checks

What stops generated code from being usable fails `pikku all` as `PKU467`, with the id of the problem in the message:

- a missing root `package.json`, `@pikku/core` or zod 4;
- a scaffold written outside the scaffold directory, or an addon declared twice;
- two copies of a Pikku package in one install, or an import of a subpath a workspace package does not export. These run for the project at the workspace root; a root with no `pikku.config.json` is checked by `pikku validate`.

It also warns about the project layout. `pikku validate --strict` fails on that.

## What it is given

| Argument | Holds                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| services | `meta`, `files`, `config` (the project's `pikku.config.json`) and `logger`. None of the app's own: nothing is running.                          |
| data     | `release`, set only when the run decides whether the project can ship (`--strict`, or a deploy). `addon`, set only for a check an add-on ships. |
| wire     | `report.error`, `report.warn` and `report.info`. Only an error fails the run.                                                                   |

`meta` is everything Pikku generated: `functions`, `http`, `workflows`, `agents`, `secrets` and so on. Each invocation gets a frozen snapshot. `meta.usersOf(id)` lists what uses a function: its routes, channels, schedules, queues, workflow steps, agents and the functions that call it. What an installed add-on does inside its own package is not included, nor is a client calling an exposed function by name, so "nothing uses it" is only certain for a function that is not exposed.

`files` provides `exists`, `read` and `find`. Reads and searches are cached within an invocation.

## Error, warning or nothing

- The project uses X, and X cannot work without Y: an error.
- Probably a mistake, but there are good reasons to do it: a warning.
- The project does not say: report nothing.

A check that throws, cannot be loaded or takes over two minutes is an error too, so it never looks like one that passed.

An app turns a problem off, or changes its severity, by its id:

```json
{ "validate": { "rules": { "webhook-missing": "off" } } }
```

## Checking each package

The CLI imports a project or add-on check, evaluates `applies` and runs `func` in separate processes. Each phase has a two-minute deadline. When a phase times out, the CLI stops that process, keeps any findings already received and reports a failure. Avoid relying on module state between phases. Checks run with your permissions and should only read data.

A project check runs once and reads generated metadata from the main package if there is one. With `scope: 'package'` the check runs on the project root and each package, one at a time. Each run gets that folder's own `files`, `config` and `meta`. The root's metadata may be empty. The project's `validate.rules` hold in its packages too.

## Shipping checks in an add-on

An add-on declares checks the same way, and an app that wires it runs them; the add-on itself does not. `pikku all` in the app adds them to its list, so run it after installing or updating an add-on. A remote add-on's are left out, because its package is not installed.

The app chooses the add-on's name, so a check reads it from `addon`:

```typescript
import { pikkuCheck } from '#pikku/addon/check'

export const requireWebhookRoute = pikkuCheck({
  title: 'Subscriptions hear about cancellations',
  func: ({ meta }, { addon }, { report }) => {
    if (!meta.usersOf(`${addon!.name}:createSubscription`).length) return
    if (meta.usersOf(`${addon!.name}:webhook`).length) return
    report.warn('webhook-missing', {
      message:
        'Subscriptions are sold, but nothing hears when one is cancelled',
      fix: `Wire ${addon!.name}:webhook to a POST route`,
    })
  },
})
```

Its problems carry the name too, as `stripe:webhook-missing`, in the report and in `validate.rules`.

## Testing one

Hand it a made-up `meta`, with only what it reads:

```typescript
import { projectMeta, runCheck } from '@pikku/cli/check'
import { requirePaymentSucceededTrigger } from './payment-succeeded-trigger.check.js'

const found = await runCheck(requirePaymentSucceededTrigger, {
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
