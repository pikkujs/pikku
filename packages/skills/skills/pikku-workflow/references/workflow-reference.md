# Pikku Workflow Reference

## Step execution: inline vs queue dispatch

Whether a step runs **inline** (same process/session, no queue round-trip) or is **dispatched to the queue** is decided **purely by the step's function** — there is no workflow-level or per-call dispatch flag. `workflow.do(...)` options are only `description`/`retries`/`retryDelay`/`compensate: false`.

- **Steps default to inline.** Most steps don't need their own worker; running them inline avoids a queue round-trip per step, so a normally-started workflow executes its whole chain in one orchestrator pass.
- **`workflowQueued: true` opts a function out.** Set it on the **function config** (`pikkuFunc` / `pikkuSessionlessFunc`, same level as `auth`/`expose`) to dispatch that step via the queue — for expensive/long-running steps that deserve their own worker, retry isolation, and concurrency limits. `workflowRetries` and `workflowTimeout` sit alongside it.
- **Run-level `inline` is separate** and only controls whether the _whole run_ executes in-process without queue infrastructure (set automatically when there is no `queueService`, or via `startWorkflow(..., { inline: true })`). It governs sleep handling, not per-step dispatch.

A step gets its initial attempt plus `retries` more attempts. A parallel sibling can finish while a queued step waits to retry. The workflow waits for that retry before entering its catch block. Set `compensate: false` on an individual call to exclude it from the unwind. Keep labels deterministic on replay. Repeats use the next free suffix, so a literal label such as `Send#1` gets its own result even after two `Send` calls.

Call `new WorkflowCancelledException(workflow.runId, reason)` to cancel with a message. The first argument is the run ID. A single argument leaves the cancellation message at its default.

For incident-triggered workflows, pass both arguments from `incidentHost.handoff` unchanged into the server's `rpc.startWorkflow`. The options carry the stable run ID, trigger origin and approved workflow name and graph hash. An existing run can answer a retry across a deployment only when its saved version and origin match.

A compiled workflow pins versioned step functions. Keep the older implementation available while runs still reference it. If a run suspends with `RPC_NOT_FOUND`, redeploy the missing version and resume that run. Completed steps reuse their saved results.

The rule (`dispatchStep`):

| Function `workflowQueued` | `queueService` present? | Result                  |
| ------------------------- | ----------------------- | ----------------------- |
| default / `false`         | any                     | **inline**              |
| `true`                    | yes                     | **queued** (own worker) |
| `true`                    | no                      | **throws**              |

```typescript
// Push this one expensive step onto the queue; every other step stays inline:
export const renderLargeReport = pikkuSessionlessFunc({
  workflowQueued: true, // dispatch via queue instead of running inline
  workflowRetries: 3,
  workflowTimeout: '5m',
  input: ReportInput,
  output: ReportOutput,
  func: async (services, data) => {
    /* ... */
  },
})
```

`workflowQueued: true` **requires** a `queueService`. Without one the step throws
rather than quietly running inline — a step marked for its own worker usually
carries timeout and concurrency expectations that inline execution would silently
violate, so failing loudly is safer than proceeding.

## HTTP workflow wiring (manual)

Usually auto-scaffolded via `scaffold.workflow`. To wire by hand:

```typescript
// Start a workflow
wireHTTP({
  method: 'post',
  route: '/onboard',
  func: workflowStart('onboardUser'),
})

// Execute workflow steps (called by the orchestrator)
wireHTTP({
  method: 'post',
  route: '/onboard/run',
  func: workflow('onboardUser'),
})

// Check workflow status
wireHTTP({
  method: 'get',
  route: '/onboard/status/:runId',
  func: workflowStatus('onboardUser'),
})
```

## Suspend / resume example

```typescript
import { z } from 'zod'
import { pikkuWorkflowFunc } from '#pikku/workflow/pikku-workflow-types.gen.js'

export const approval = pikkuWorkflowFunc({
  description: 'Submit a request and wait for approval',
  input: z.object({ requestId: z.string() }),
  output: z.object({ approved: z.boolean() }),
  func: async (services, data, { workflow }) => {
    await workflow.do('Submit request', 'submitRequest', data)
    await workflow.suspend('Awaiting approval') // pauses here until externally resumed
    const result = await workflow.do('Check result', 'getApprovalResult', data)
    return { approved: result.approved }
  },
})
```

## Approval gates: enforcement and record

`workflow.approval` options are `schema` (a value, not a generic, and an exported module-level const so the compiled workflow can import it), `expiry`, `approvers` (`'any' | 'owner' | 'not-initiator'`) and `approverScope`; any other option is PKU641. `WorkflowStepOptions` on `workflow.do` are the ones listed at the top of this file. Neither type, nor `WorkflowRunService`, is printed by `pikku doc`.

`approvers` and `approverScope` are enforced in two phases, because a decision can legitimately arrive before the run has reached the gate:

- **At submission**, if the run has reached the gate. Reaching it publishes the policy into the run state, so the approve entrypoint judges the caller and refuses with a **403**.
- **On replay**, for a decision that arrived before the gate: there was no policy yet, so it is accepted and judged when the workflow reaches the gate. Failing there discards the decision and leaves the gate closed, exactly as a decision that fails the schema does.

So the same rejected decision surfaces as an HTTP error or a silently re-closed gate depending on timing. Both are audited.

An answer must arrive before the approval deadline. A late answer receives HTTP 409 even if the wake job is delayed. A valid answer recorded before the deadline still counts when replay happens later.

A settled decision carries `decidedBy` and `decidedAt`, so the answer keeps its provenance in the step result:

```typescript
if (signOff.status === 'decided') {
  logger.info(`signed by ${signOff.decidedBy?.userId} at ${signOff.decidedAt}`)
}
```

That record is deleted with the run (`deleteRun` cascades to steps and history), and a _refused_ attempt never reaches a step. So every answer is also written to the audit sink as `workflow.approval.decided`, with `outcome: 'success' | 'denied'`, the decider under `userIdentity`, and the run, reason and refusal in `metadata`. Wire an `audit` service to keep it; a project without one records nothing and is otherwise unaffected. Two limits: the event carries who answered and when, not the decision payload, so it cannot show afterwards whether the expense was approved or declined; and `success` is recorded before the answer is schema-validated, so an invalid answer can be logged as `success` while the gate stays open. When an audit trail needs the settled decision, write it yourself (in the answering function) to a record that outlives the run.

## Waiting with a deadline

`workflow.waitFor(name, { check, input, until, every, timeout })` calls the `check` function as step `<name> #1`, `#2`, ... until `until(result)` holds, sleeping `<name> #n wait` between attempts. The number of attempts is `floor(timeout / every) + 1`, fixed by the options, so a replay makes exactly the same attempts and never calls `check` again for one that already ran. It resolves to `{ timedOut, result, attempts }` and does not throw on a timeout:

```typescript
const w = await workflow.waitFor('Wait for placement', {
  check: 'checkPlacement',
  input: { key: data.key },
  until: (r) => r.placed,
  every: '15s',
  timeout: '20m',
})
if (w.timedOut) {
  await workflow.do('Release the claim', 'releasePlacement', { key: data.key })
  throw new Error('No placement before the timeout')
}
return { hostId: w.result.hostId }
```

`check` is a string literal (an RPC name) and `until` a one-expression arrow. A wait inside a parallel loop body is PKU641: use a sequential loop, or a child workflow per item.

## Tracing

A run owns one trace, stored on `run.wire.traceparent`. It starts from the wire or
the caller's `rpc`; a start with neither, such as a trigger, gets a new trace. Every
step, retry, sleep wake-up, resume, child workflow, recovery and job a step
enqueues stays on it. Each hop is a new span whose parent is the span that started
the run. An agent's tool calls are the exception: they are not on the run's trace
yet.

## Restarts

A run survives a crash or deploy. `pikku dev` and `pikku serve` recover it at startup and every 30s: a sleep keeps its deadline, and a step caught in flight runs again as a new attempt. A settled step never reruns. So a step can run more than once: make its side effects idempotent on `workflowStep.invocationId`, which stays the same across attempts within one run. Separate runs for the same operation (duplicate deliveries that each start a run) get different ids, so an effect that must be unique across runs, such as a charge, takes a stable key for the business operation (`order-${orderId}-charge`) instead. A step with `retries: 0` caught in flight fails instead. Any other host calls `workflowService.startRecovery()` once the queue is consuming. Set `workflow.recovery: false` to turn it off.
