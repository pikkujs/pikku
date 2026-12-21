---
name: pikku-workflow
description: >-
  Durable workflows: pikkuWorkflowFunc, workflow.do/sleep/suspend/approval/waitFor, compensate. For multi-step work and anything a trigger starts (schedule, event, webhook, form submit), even with one step.
installGroups: [core]
---

# Pikku Workflow

What to reach for and why. For how to call it, run this once: `pikku doc workflow pikkuWorkflowFunc TypedWorkflow wireScheduler`. Depth: `references/workflow-reference.md`.

## Is it a workflow?

- **A trigger starts it → workflow, even with one step.** A schedule, event, webhook or form submit that kicks off background work. Owners see "trigger, then steps", and Studio shows which step failed; a queue job hides that. Do not move a workflow to a queue worker on your own.
- **It crosses a boundary that can fail and must not be lost or run twice** (payment, third-party call, email, a wait for a person) → workflow.
- **Someone must approve → `workflow.approval`,** never a status column of your own.
- **On-screen request/response, or one local algorithm → plain function.** Do not wrap it.
- **All-or-nothing writes → one `kysely.transaction`,** in one step or a plain function, never split across steps. A step is a unit of retry, not atomicity: nothing opens a transaction around it.

## When to enable workflow routes

For HTTP access to an exposed workflow, check `scaffold.workflow` in
`pikku.config.json`. If missing or `false`, run `pikku enable workflow` followed by
`pikku all`. This generates HTTP routes. It does not schedule a job.
For a daily 8am task, use the scheduler example below with the requested
schedule. Keep internal workflows private.

## Rules

- A retried step re-runs its side effects, and a run recovered after a crash re-runs the step caught in flight. Durability is at-least-once, so a charge or email can fire twice. Pass a stable idempotency key built from the workflow's own data (`order-${orderId}-charge`), never `randomUUID()` or `Date.now()`, as an `idempotencyKey` field of the step's input: `await workflow.do('Charge the card', 'chargeCard', { orderId: data.orderId, idempotencyKey: `order-${data.orderId}-charge` })`. The function (yours, or an addon function that takes one) uses it as the unique key of the effect.
- Every step is a pikku function. Input and output are Zod schemas, not generics.
- `pikkuWorkflowFunc` is the default. `pikkuWorkflowGraph` only with the owner's approval, never to dodge an error. Every workflow runs from its compiled graph; `pikkuWorkflowComplexFunc` is gone (PKU643), so work the DSL cannot hold goes into a pikku function the workflow calls as a step.
- Declare `compensate` on the function itself; the engine runs it. Use a milestone to bound the unwind. An expected failure (a quote provider with no price) is not that: return a structured outcome from the step and let the workflow branch to a fallback. Compensation is for failures that should unwind the run. `try`/`catch` around steps is for recovering in the workflow itself (report and carry on with the next item): the catch sees a step that failed after its retries as `e` with `name`, `message`, `code` and `status` (the HTTP status of a refusal, when it has one; type it: `(e as Error).message`), never the run pausing, suspending or being cancelled. No `finally`.
- A sub-workflow is for a real orchestration you also start on its own. A child that would be one step is a function.
- A schedule or other trigger has no signed-in user, so the run has no session: its steps are `pikkuSessionlessFunc`. A `pikkuFunc` step fails at run time, and `pikku validate` won't say so.
- A trigger never calls `rpc.invoke`, and never adds scheduler or workflow services: `pikku dev`, `pikku serve` and stages bring them. A custom host provides `workflowService` in its singleton services before a trigger calls `rpc.startWorkflow`, and a scheduled trigger also needs a scheduler or platform cron.
- Workflows go in `packages/functions/src/wirings/*.workflow.ts`, exported. Start, run, status and approve routes come from `scaffold.workflow`, and reach only workflows marked `expose: true` (anything else answers 404).
- Loops in a workflow body: `for...of` with `await workflow.do(...)` is the durable sequential fanout and stays (strict-mode `no-await-in-loop` is off for `*.workflow.ts`); for parallel steps use `Promise.all(items.map(...))` over `workflow.do`. A parallel body runs one step per item (an `if`/`switch` may choose which), then only assignments such as `done.push(item.id)`; more than that is a child workflow started per item. Never `mapConcurrent` from `@pikku/core/utils` inside a `pikkuWorkflowFunc` body: it runs plain async work that is not recorded as steps. Bounded concurrency in a workflow fanout is a separate future change.
- Waiting for something outside (a host to come up, a DNS record, a deploy to finish) is `workflow.waitFor`, never a hand-made loop of check and sleep: `const w = await workflow.waitFor('Wait for the host', { check: 'checkHost', input: { hostId }, until: (r) => r.ready, every: '15s', timeout: '20m' })`. Each attempt is a step and each pause a durable sleep, so no worker is held. A timeout is a result, not an error: branch on `w.timedOut`, read the last check from `w.result`.
- On a schedule, the `wireScheduler` func is a `pikkuVoidFunc` that only starts the workflow, in the workflow's file: `func: async (_services, _input, { rpc }) => { await rpc.startWorkflow('weeklyReport', {}) }`, and `rpc.startWorkflow` is called the same way from a function. A cron has no session.
- An approval takes a real `schema`, and the workflow branches on the result. A no is an answer (`approveStep` with `{ approve: false }`), never `updateRunStatus('cancelled')`, which skips compensation. Waiting approvals come from `WorkflowRunService`, not the `workflowRuns` table.
- A `pikkuWorkflowFunc` body is compiled into a graph, and the run executes that graph, not the TypeScript. So the body may only contain what the graph can hold; anything else fails the build with PKU641 and says what to do instead, usually "move it into a step function".
  - **Statements:** awaited `workflow.do` / `sleep` / `suspend` / `milestone` / `approval` / `waitFor`; `const`/`let` (also inside blocks); assignment, `+=`, `-=`, `++`, `--`, `arr.push(x)`, `obj.a.b = x`; `if`/`else`; `switch` with literal cases; `for (const x of ...)`; `await Promise.all(items.map(...))` and `await Promise.all([workflow.do(...), ...])`; `try`/`catch`; `return`; `throw new Error(...)` (fails the run) and `throw new WorkflowCancelledException(...)`.
  - **Destructuring** is a `const` object pattern of the input (`const { orderId, customer: { id } } = data`, or `async (_services, { orderId }, { workflow })`) or of an awaited step result (`const { total, items } = await workflow.do(...)`). A destructured name is an alias: every read of it is a read of `data.orderId` or of the step result's field, and a null or undefined object still throws a `TypeError` at the statement. Refused: a default (`{ a = 1 }`, it applies only on `undefined`; handle the missing value where it is read), a rest element, an array pattern (except `const [a, b] = await Promise.all([...])`), `let`/`var`, a computed key, a `__proto__`/`constructor`/`prototype` key, binding the name `workflow` or `scenario`, destructuring `data` when the body also assigns to `data`, destructuring anything else (a property path such as `data.customer`: nest the pattern instead; `workflow` itself; a `waitFor`, `approval` or `Promise.all` result), and destructuring inside a parallel body.
  - **Expressions:** literals, names, `a.b`, `a?.b`, `a[i]`, arithmetic, comparison, `&& || ! ??`, ternary, template strings, array and object literals, spread, `.length`, and these helpers only: `.includes .startsWith .endsWith .join .slice .split .trim .toLowerCase .toUpperCase .toFixed`, `String()`, `Number()`, `Boolean()`, `JSON.stringify(x)` (one argument), `Object.keys/values/entries`, `Math.min/max/round/floor/ceil/abs`, and `.map/.filter/.some/.every/.find/.reduce` with a one-expression arrow (`(x) => x.price * x.qty`). The run's own id and name are values: `workflow.runId` and `workflow.name` (`scenario.runId` and `scenario.name` in a scenario); calling or assigning them is refused.
  - **Rejected:** any other call (your own helpers, `JSON`, `console`, `Date`, `Array.from`), `new` (except in a `throw`), `while`, `do`, `for(;;)`, `for..in`, `break`/`continue` in a loop (filter first or use `if`), `finally`, an inline `workflow.do` function, an un-awaited `workflow.do`, `forEach`, a `map`/`reduce` that calls a step, services from the first parameter, a name the workflow never declared, and a module value that is not a literal `const`. `Date.now()`, `new Date()`, `Math.random()` and `crypto.randomUUID()` belong in a step function, which records their result.
  - **Fixed when it compiles:** the function a step calls (`workflow.do('Charge', 'chargeCard', ...)`, a scenario step's function, `expectError`'s RPC) and every step option (`{ retries: 3, retryDelay: '30s', description: '...', compensate: false }`, written inline, by name: no computed `[key]`, no spread) are a string or number literal or a `const` of one (`{ retries }` with `const retries = 3` is fine; a negative count or delay is refused); a template, a concatenation, a `let` or an input field there is refused (branch with `if`/`switch` to call a different function). A sleep duration may be any value: ``workflow.sleep('Cool off', `${data.minutes}min`)`` sleeps for what the template computes.
  - **The input parameter** may be reassigned only by a statement of its own at the top of the body (`data = await workflow.do(...)`); later reads see the new value. Inside an `if`, a loop, a `try` or a callback it is refused: bind the result to its own name, or copy the input into a `let` (`let current = data`) and reassign that. A default on the input parameter (`data = { ... }` in the signature) is refused: handle a missing input where it is read.
  - **A step result goes to a name**, never straight into a property: `data.x = await workflow.do(...)` or `cur.x = await workflow.do(...)` is refused. Write `const result = await workflow.do(...)`, then `cur.x = result`.
  - **Inherited members** are not fields: reading `r.toUpperCase`, `data.toString`, `items.map` or `n.toFixed` without calling it, or destructuring one, is refused, because the graph reads only a value's own fields. Calling the supported helpers is fine, and so is a field the value's type declares (`data.filter` on `{ filter: string }`); a `const` key counts as the name it holds (`data.s[k]` with `const k = 'padEnd'`). Off a value typed `any` only `Object.prototype` members (`toString`, `valueOf`, `hasOwnProperty`, ...) are refused, since real fields share names with array and string methods; such a read that reaches an inherited member fails the run instead, so type step results and inputs.
  - `pikku meta workflows get <name>` prints the compiled steps, which is the check that the body was read as you meant.
- An approval's `schema` is an exported module-level const (`export const Decision = z.object({ approve: z.boolean() })`), because the compiled workflow imports it by name; the decision is validated with that real schema.
- `approvers` is required: leaving it out is compile error PKU645. `any` is not an authorization boundary, so choose `owner` or `not-initiator` when it matters who decides. `not-initiator` only excludes the starter: any other signed-in user passes, whatever their role. To limit the decision to a group, add `approverScope` or equivalent route permissions. The approve route needs a session, even on an `auth: false` workflow; a function calling `approveStep` with no session is the application answering and is not judged against the policy.

## A scheduled report, whole

The whole shape, so write it rather than look for one to copy. Steps go in `packages/functions/src/functions/<area>/*.function.ts`, one file each, with the columns from `pikku meta db <table>` and the email from the pikku-emails skill.

```ts
// packages/functions/src/wirings/weekly-report.workflow.ts
export const weeklyReport = pikkuWorkflowFunc({
  input: z.object({ teamId: z.string() }),
  output: z.object({ sent: z.number() }),
  func: async (_services, data, { workflow }) => {
    const report = await workflow.do('Count the week', 'countWeek', data)
    return await workflow.do('Email the figures', 'sendWeeklyReport', report)
  },
})

export const startWeeklyReports = pikkuVoidFunc({
  func: async ({ kysely }, _input, { rpc }) => {
    const teams = await kysely.selectFrom('team').select('teamId').execute()
    for (const { teamId } of teams)
      await rpc.startWorkflow('weeklyReport', { teamId })
  },
})

wireScheduler({
  name: 'weeklyReport',
  schedule: '0 6 * * 1',
  func: startWeeklyReports,
})
```

```ts
// A step: counts or sends, and takes everything it needs as input.
export const sendWeeklyReport = pikkuSessionlessFunc({
  input: WeekReport,
  output: z.object({ sent: z.number() }),
  func: async ({ emailService }, report) => {
    await emailService.send({
      to: report.email,
      template: {
        name: 'weekly-report',
        locale: report.locale,
        data: { count: report.count },
      },
    })
    return { sent: 1 }
  },
})
```

## Step calls, all in one place

**When the CLI cannot tell you, report it; do not dig for it.** `pikku doc`, `pikku meta` and `pikku addons search` are the source of truth for how Pikku is called and what this project has. If one fails, or lacks a fact you need, run `pikku report "<the exact command and what was missing>"` once, then carry on from what you do know. Do not read `node_modules`, `dist` or `.pikku` to work around it: the report is how the gap gets fixed.

Every call is made on `workflow` (third argument of `func`), each step has a unique name, and none needs a read of `node_modules` or `.pikku` to learn its shape:

```ts
await workflow.do('Load the order', 'loadOrder', data) // a function, or 'addon:function'
await workflow.do('Charge', 'chargeCard', input, {
  retries: 3,
  retryDelay: '30s',
}) // options: description, retries, retryDelay, compensate: false
await workflow.do('Latest item', 'addon:listLatest', null) // a function that takes no input is given `null` ({} and leaving it out do not type-check)
await workflow.sleep('Wait two days', '2d') // a duration string: '30s', '5min', '2h', '2d' (whole numbers, no spaces)
const answer = await workflow.approval('A manager approves', {
  schema: Decision,
  approvers: 'not-initiator',
  expiry: '48h',
}) // Decision is an exported const
const w = await workflow.waitFor('Wait for the host', {
  check: 'checkHost',
  input: { hostId },
  until: (r) => r.ready,
  every: '15s',
  timeout: '20m',
}) // { timedOut, result, attempts }
await Promise.all(items.map((x) => workflow.do(`Notify ${x.id}`, 'notify', x))) // parallel fanout; a for...of with await is the sequential one
```

A branch is a plain `if`/`else` on an earlier step's result. A child workflow is a `workflow.do` whose function is another `pikkuWorkflowFunc`'s name. `pikku meta workflows get <name>` prints the steps the compiler found, which is the check that each call above was read as a step.

## An approval, whole

Four pieces: the workflow with its gate, a function that starts it, one that lists what waits, and one that answers. The gate's `reason` is one exported constant, because the answer must name the same gate or it lands on nothing.

```ts
// packages/functions/src/wirings/expense-approval.workflow.ts
export const EXPENSE_APPROVAL = 'A manager approves the expense'
export const ExpenseDecision = z.object({ approve: z.boolean() })

export const expenseApproval = pikkuWorkflowFunc({
  input: z.object({ expenseId: z.string(), teamId: z.string() }),
  output: z.object({ approved: z.boolean() }),
  func: async (_services, data, { workflow }) => {
    const decision = await workflow.approval(EXPENSE_APPROVAL, {
      schema: ExpenseDecision,
      approvers: 'not-initiator',
      expiry: '7d',
    })
    if (decision.status === 'expired' || !decision.data.approve)
      return { approved: false }
    await workflow.do('Mark the expense approved', 'markExpenseApproved', data)
    return { approved: true }
  },
})
```

```ts
// Start: a pikkuFunc the screen calls. `rpc.startWorkflow` returns { runId }.
const { runId } = await rpc.startWorkflow('expenseApproval', {
  expenseId,
  teamId,
})

// List: a run at a gate is `suspended`. `limit` applies before your team filter, so page through
// every suspended run (or use a team-filtered query) rather than reading only the first 50.
const runs = await workflowRunService.listRuns({
  workflowName: 'expenseApproval',
  status: 'suspended',
  limit: 50,
})
const waiting = runs.filter(
  (run) => (run.input as { teamId?: string }).teamId === teamId
)

// Answer: your own pikkuFunc with the project's permission, so the rule of who decides is yours.
// Check the run belongs to the caller first, then:
await workflowService.approveStep(runId, EXPENSE_APPROVAL, { approve }, session)
```

`workflowRunService` and `workflowService` are optional services: check them and throw `MissingServiceError` when absent. The generated `/workflow/<name>/approve/:runId` route only knows `approvers` and `approverScope`; a rule the project already writes as a permission belongs in the answering function. The scaffolded route does not run that function's permission or ownership check, so any signed-in user can approve through it: protect or disable the scaffolded approve route, and use `approverScope` only when it enforces the same policy, including any run-ownership check.
