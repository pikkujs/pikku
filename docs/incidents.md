# Issue and incident management

An issue records a recurring finding. An incident groups the findings that need a coordinated response. Detection and human commands use deterministic code. The module has no AI dependency.

## Declare a policy

```ts
import { defineIncidentPolicy } from '@pikku/core/incidents'
import { pikkuFunc } from '#pikku/function'

export const rapidFailures = defineIncidentPolicy({
  name: 'Rapid failures',
  description:
    'Notify a responder after ten failed operations in thirty seconds.',
  rules: [
    {
      id: 'burst',
      when: { errors: 10, within: '30s' },
      action: 'incident',
      severity: 'high',
    },
  ],
  recovery: {
    within: '1m',
    minRequests: 20,
    errorRateBelow: 0.01,
    consecutive: 2,
  },
})

export const checkout = pikkuFunc({
  incidentPolicy: [rapidFailures],
  func: async () => ({ accepted: true }),
})
```

Use literal exported constants. The inspector records the export name as the policy ID in the function metadata. The name and description are human-readable. Regenerate with `pikku all` after changing policies. Confirm that the expected entries are present in `function/pikku-functions-meta.gen.json`. A host must ingest telemetry and supply that function’s policy map to a manager.

Policy definitions and previews reject unknown fields, mixed metrics and unsupported precision. Use `minRequests` for `errorRate` and `p95` rules. Count rules use `errors` alone. Set `severity` only for an incident action. Error rates use increments of 0.0001 and must be positive.

## Change a threshold

Use `applyIncidentThreshold(policies, change)` to build a candidate for an isolated replay. It validates one existing rule and preserves its action, severity, window and recovery conditions. Thresholds use whole counts for `errors`, ratios at basis-point precision for `errorRate`, and milliseconds in whole seconds for `p95Ms`.

Persist authorized revisions in the host. Pass the original policies and their ordered `thresholdRevisions` to each manager, including after a restart. Each revision has a unique version and a strictly increasing effective time per rule. Keep changes scoped to the same deployment, subject and authorized partition.

```ts
const thresholdRevisions = [
  {
    policy: 'rapidFailures',
    rule: 'burst',
    metric: 'errors',
    threshold: 8,
    version: 'review-2',
    effectiveAt: 1800000000000,
  },
] as const
```

A rule selects the revision in effect at its most recent eligible outcome in the final window. For counts this requires a fault, for p95 a success, and for error rates either outcome. Earlier samples in the window still count. A timer or replay of old data alone cannot activate a new threshold. Each revised match carries `thresholdVersion` alongside the episode's original policy version. The host enforces authorization, revision checks, audit retention and limits on changes.

## Bind the runtime

The incident scaffold uses `incidentHost`. With a configured database, run `pikku all` and `pikku db generate`. Review the runtime migration and apply it with `pikku db migrate`. The Kysely declaration supplies `pikku_incident_group` and `pikku_incident_entry` and marks the entries as personal data. Leave it out of the application's table declarations. If using the SQL store directly without the host, apply `incidentsSchema` explicitly.

```ts
import {
  IncidentManager,
  IncidentSinks,
  createIncidentHost,
} from '@pikku/core/incidents'
import { KyselyIncidentStore } from '@pikku/kysely'

const sinks = new IncidentSinks()
sinks.add(ticketAdapter, {
  'runtime.degraded': ['incident.declared', 'incident.resolved'],
})
const manager = new IncidentManager(new KyselyIncidentStore(db), {
  scope,
  subject: 'checkout',
  policyVersion: releaseId,
  policies: functions.checkout.incidentPolicy,
  sinks,
})
const incidentHost = createIncidentHost(async () => [manager], checkGrant)
```

Install the incident table through the Kysely schema mechanism. The in-memory store is for tests. Use one manager per organization, project, stage, hosted tenant, subject and type. Supply a catalog of these managers on every process restart. The catalog must include pending assignments and overdue deadlines. The reference host scans this catalog, so keep it bounded.

Set `scaffold.incidents` to `true` in the CLI config and return `incidentHost` in singleton services. The scaffold emits viewer, responder and administrator roles, scopes, permission checks, RPCs, a trigger source, a response workflow and separate one-minute schedules for provider delivery and application workflows. Implement `checkGrant(scope, access, session)` using current membership and resource ownership. Reject unauthorized targets and ambiguous tenant matches. For each list or get request, the host checks access before loading and again before returning the result. This includes every page requested through MCP. The host checks access before opening a direct command and again after reading each state snapshot, including retries. Its catalog may rebuild managers, but the organization, project, stage, tenant, subject and type must still match. If the grant disappears or points to another group, the host denies the request with HTTP 403. Keep the grant lookup read-only and use current membership on every call. If revocation must be atomic with the write, enforce membership in the storage transaction too.

## Choose which incident operations to expose

Each option below defaults to false. Setting `scaffold.incidents` to `true` generates internal RPC functions and workers. A project that previously exposed these preview RPC functions needs to opt back in with `expose`.

| Option under `scaffold.incidents` | Surface                                                                                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expose`                          | Expose the regular functions through public RPC when the project enables that endpoint. Direct mutations require their action scope and `pikku:incidents:direct`. |
| `mcp`                             | Offer `listIssues`, `getIssue`, `listIncidents` and `getIncident` as MCP tools.                                                                                   |
| `mcpCommands`                     | Offer six separate MCP tools that execute existing human decisions. These tools stay outside public RPC.                                                          |

For a delegated responder with read access use this configuration.

```json
{ "scaffold": { "incidents": { "mcp": true, "mcpCommands": true } } }
```

| MCP tool                        | Action scope                   | Additional scope                           |
| ------------------------------- | ------------------------------ | ------------------------------------------ |
| `confirmedRequestInvestigation` | `pikku:investigations:request` | `pikku:incidentTools:requestInvestigation` |
| `confirmedDeclareIncident`      | `pikku:incidents:declare`      | `pikku:incidentTools:declareIncident`      |
| `confirmedAcknowledgeIncident`  | `pikku:incidents:respond`      | `pikku:incidentTools:acknowledgeIncident`  |
| `confirmedEscalateIncident`     | `pikku:incidents:respond`      | `pikku:incidentTools:escalateIncident`     |
| `confirmedResolveIncident`      | `pikku:incidents:respond`      | `pikku:incidentTools:resolveIncident`      |
| `confirmedRequestFix`           | `pikku:incidents:requestFix`   | `pikku:incidentTools:requestFix`           |

Grant only the required scopes. The responder and administrator roles allow direct commands. Avoid those roles, ancestor grants and wildcards for a delegated client. The host's resource check receives both access names without the `pikku:` prefix. It must check current authority on the selected partition.

Supply `createIncidentHost(catalog, checkGrant, workflowGrant, loadConfirmation)`. Pass `undefined` for the workflow grant if unused. The fourth argument is an `IncidentConfirmationLookup`. It reads a durable record from your own authenticated human approval process. Check the original approver's authority and revocation on every lookup. Return `undefined` when unavailable. The lookup can run multiple times during one command. Keep it read-only and preserve the record for replay.

For example, a reviewer approves acknowledgement of one incident at version 3. Persist an immutable `IncidentToolConfirmation` with the full manager context including organization, hosted tenant, subject and type. Include `id`, a unique opaque `confirmationId`, the delegate's `principalId`, the human's `confirmedBy`, `confirmedAt` and `expiresAt` in epoch milliseconds, `tool: 'acknowledgeIncident'`, `expectedVersion: 3` and a sanitized `reason`. Declaration and escalation also require an approved severity. Use a short expiry. Keep raw credentials and sensitive evidence outside the record.

The client sends only `projectId`, `stageId`, `subject`, `id` and `confirmationId` to `confirmedAcknowledgeIncident`. It gets back the affected ID and version. The host checks permissions and the stored decision again on write retries. The command receipt retains the confirmation ID, reviewer, tool, decision times and the event's causation ID. A matching retry can recover the same result while the grant and confirmation remain valid. Investigation and fix requests still require separate downstream spend checks and change approval. Manual resolution leaves recovery unverified.

## Read issues and incidents

Use `listIssues` and `listIncidents` with the authorized project, stage and subject. Pass the returned `nextCursor` unchanged as `cursor` on the next call. The same options work with `manager.issues.list()` and `manager.incidents.list()`. The default page contains up to 25 rows. Pass an integer `limit` from 1 to 100. A missing `nextCursor` means the page is the last one.

Results sort by most recent activity first and then ascending ID. An issue uses its latest observation or later lifecycle action. An incident uses its lifecycle events and the latest breach while active. Updates can move a row above the previous page boundary. Refresh from the first page to see newly active rows. The cursor preserves the original boundary even if the last row moves. It requires the same partition, list and a visible anchor row. A cursor grants no access. Restart the list if the cursor is invalid.

## Ingest and recover

Call `manager.issues.report(fact)` for a single terminal outcome or `manager.reportBatch(facts)` for up to 1,000 outcomes. Provide event ID, operation ID, event time in epoch milliseconds, outcome and optional duration. Supply a sanitized low-cardinality cause. Use opaque evidence references. A duration must be finite and nonnegative. A repeated operation with a conflicting outcome, duration or timestamp fails the entire batch. Each retained event ID belongs to one operation. Redelivery with another event ID records the extra ID on the original sample and counts the operation once. Reuse the original event ID whenever possible to bound storage. The manager evaluates events with the same timestamp together so their order cannot change a rate threshold. One fault opens an issue. The evaluator combines matches using the highest severity. Inspect a proposal without writing by calling `evaluateIncidents(policies, samples, asOf, complete, baselineMs)`.

A single rolling count needs only positive evidence. Sustained counts require complete windows. Error rates require a minimum request count. Latency uses successful durations and nearest-rank p95. A relative threshold also needs a positive baseline. Multiple consecutive windows align to UTC intervals. Late evidence older than 60 seconds cannot independently page. The store retains a day of samples when processing new batches and rejects older intake. Never replay a backfill against live destinations.

For relative latency, supply a trusted positive `baselineMs` or opt into automatic history by passing `latencyCoverage` to the manager. Use a stable identifier for the verified producer roster. Rotate it when coverage, deployment or stage ownership changes. Set only one baseline source. An automatic rule looks like this.

```ts
const slowCheckout = defineIncidentPolicy({
  name: 'Checkout delay',
  description: 'Sustained slowdown against the preceding week.',
  rules: [
    {
      id: 'slow',
      action: 'incident',
      severity: 'high',
      when: {
        p95: '1s',
        baselineMultiple: 2,
        within: '5m',
        consecutive: 3,
        minRequests: 100,
      },
    },
  ],
  recovery: {
    within: '5m',
    consecutive: 1,
    minRequests: 100,
    p95Below: '1s',
    errorRateBelow: 0.01,
  },
})
```

`usesLatencyHistory(when)` recognizes a relative p95 rule with three five-minute windows and a minimum of at least 100 successful operations per window. Call `advanceFromTelemetry` at least once per completed window and persist the group snapshot even while its issue history is empty. The reference uses the median of at least 24 covered, fault-free five-minute p95 values with at least 100 successes each. It looks back seven days from the start of the three evaluation windows. A missing reference means collect only. During degradation the reference stays fixed. The match records `baselineMs` alongside the measured p95.

`previewIncidentLatency(history, until)` prepares an isolated incident state for replaying the latest interval. Seed a separate store under the authorized group key with this state and feed it the same verified evidence. The preview excludes the last evaluated window and copies no issues, commands or deliveries. Use the same coverage identifier and policy version. Older intervals need a historical snapshot.

Call `advance(watermark, true)` only when the producer proves all relevant windows complete. Use `false` for gaps, sampling or outages. Every declaring policy must have a recovery condition or a host default. The manager validates and copies `defaultRecovery` when it starts. Require at least one complete window with at least one eligible request. If an older stored condition is invalid, the incident stays open with unknown recovery until a responder reviews it. Manual resolution records unknown recovery. Verified automatic resolution also resolves linked issues. Policy thresholds and raw timing should be exercised against sanitized local fixtures before activation.

By default, `readIncidentFailures` scans requests that started in the past minute. To catch slow failures, pass `{ now, startLookbackMs: 600_000 }`. This scans starts up to ten minutes old for requests that finished in the past minute. First ensure the store applies the half-open `rootSpans` filter `completed` to end times before limiting rows. Earlier starts and writes delayed beyond the completion window can still be missed. Treat truncated reads as incomplete.

A host with an independently verified HTTP producer roster can call `readIncidentRecovery` to prove an interval. Report the observed failures first. Then call `advanceFromTelemetry` for active groups and for subjects with rate, latency or sustained policies, including groups with only successful requests. The verified interval includes its start and excludes its end. Rate and p95 rules use the requests from that interval. A shorter interval cannot establish a full window. A fault at or after the boundary blocks recovery while leaving an earlier proven breach actionable. The exclusive boundary must be no more than one minute old.

## Domain events and snapshots

A trusted stock producer can report one finding without collecting a full inventory. Bind its manager to the authorized organization, project, stage, tenant and warehouse partition. Use `warehouse.outOfStock` as its type and keep the definition and key fields stable.

```ts
const outOfStock = defineIssue({
  name: 'Out of stock',
  description: 'No stock remains for a product in this warehouse.',
  input: z.object({ sku: z.string().min(1) }),
  key: ['sku'],
  recovery: { kind: 'snapshot', healthyChecks: 2 },
})

const receipt = await manager.issues.report(outOfStock, {
  eventId: movement.id,
  occurredAt: movement.at,
  data: { sku: movement.sku },
})
```

A positive report opens or updates an issue and breaks that key's healthy streak. It creates no page on its own. A responder can declare an incident for the returned `issueId`. A newer complete inventory supersedes old movements. Positive evidence at the same instant prevents the inventory counting as healthy. Partial checks cannot supersede movements. Human and MCP bindings cannot write observations.

Use opaque event IDs. The reference store retains up to 4,096 event receipts per partition within a rolling 24-hour window. A duplicate returns its original receipt, including after resolution. Reusing an ID with a different key or occurrence time fails. Future events, expired events and overflow are rejected. Partition high-volume producers before reaching this limit.

A scheduled stock check can call `manager.reconcile(definition, snapshot, severity)`. Set `type` to the qualified issue name and `subject` to the partition. The definition supplies a parser and key fields. Each finding is the parsed input shape. The manager stores a digest of its key. Use a new snapshot ID and increasing observation time. Partial snapshots break the healthy streak. Two complete checks without the key clear it by default. A snapshot closes the incident up to its observation time, so a later movement still opens an issue even if it is reported after the snapshot is processed. Resolving a linked issue manually never counts as a healthy observation for the incident. Call `expect({ commandId, dueAt, severity })` on a manager dedicated to one delivery generation. A receipt through `fulfil(commandId)` at the deadline wins. A late receipt preserves the missed deadline and its resolution.

## Investigation requests

Request an investigation on an open issue with `issues.requestInvestigation(issueId, command)`. This requires the investigation grant. Requests for an already pending review return the current issue. Automatic requests require the latest triage decision to still call for investigation. A human can request review when the rule returns to monitoring. Ignoring or resolving the issue, replacing the request, or opening an incident in that group supersedes pending work. Closing the incident or reopening the issue leaves the old request superseded. Request a fresh review when needed.

Ignoring an issue hides it from automatic investigation until it expires. It does not silence the group. Further failures still count toward the policy, and a matching incident rule or a snapshot with a severity still declares an incident and pages the responder. To stop a page, change the rule or its threshold.

Subscribe to the issue's own event type. A group of type `runtime.degraded` can contain an investigation for `runtime.fault` or `runtime.latency`. Check the group in the grant's scope and the requested type and event in its filter. Investigation requests alone authorize no model spend.

## Start an application workflow

Register the generated `incidentEvents` source and a handler under the same name. The source gets its name from the trigger runtime. Its input filters the event and the qualified issue type. An application can subscribe without configuring a provider.

```ts
import { incidentEvents } from './scaffold/incidents/incidents.gen.js'
import { wireTrigger, wireTriggerSource } from '#pikku/trigger'
import { pikkuSessionlessFunc } from '#pikku/function'
import { z } from 'zod'

export const assignment = z.object({ assignmentId: z.string() })
export const onStockIncident = pikkuSessionlessFunc({
  input: assignment,
  func: async ({ incidentHost }, { assignmentId }, { rpc }) => {
    await incidentHost!.handoff(
      'stock-review',
      assignmentId,
      (input, options) => rpc.startWorkflow('requestRestock', input, options)
    )
  },
})

wireTriggerSource({
  name: 'stock-review',
  func: incidentEvents,
  input: { event: 'incident.declared', type: 'warehouse.outOfStock' },
})
wireTrigger({ name: 'stock-review', func: onStockIncident })
```

Supply a third argument to `createIncidentHost(catalog, checkGrant, workflowGrant)`. The host denies all workflow assignments by default. The callback receives the full manager scope, the trusted trigger name and the filters. Check the current application service grant for that organization, project, stage, tenant, subject, type and event. Deny by returning `undefined`. A grant must include an activation time in epoch milliseconds and the approved workflow version.

```ts
return {
  since: grant.effectiveAt,
  workflow: { name: 'requestRestock', graphHash: grant.graphHash },
}
```

Record the graph hash from the generated workflow metadata when the route is approved. Store it with the activation time. Recomputing it from the running deployment on each poll would authorize replacements automatically. The activation time is inclusive. Setting it earlier can replay history. Use one stable trigger name per workflow and service identity.

The assignment and its receipt retain the approved name and graph hash. A missing version denies access. When the grant switches versions, the old assignment cannot be read or started under the new grant. Polling retires a mismatched pending assignment as obsolete once its lease expires. Inspect the old run before explicitly authorizing further work. Drain old assignments and runs before replacing a version, or keep the old trigger and workflow available while starting a separately approved trigger for new events.

Keep the handler, workflow and steps internal. The workflow needs `auth: false` for a service invocation. Use sessionless steps. Each step that needs context calls `await incidentHost.assignment('stock-review', assignmentId)` under its own grant. This returns the authorized event without the operator identity or reason. A subscription gives no permission to mutate a lifecycle. Recheck permissions for application actions separately. Run application code in the application runtime.

Run the trigger service and the generated `pikkuIncidentWorkflows` schedule together on the same host. The schedule calls `pollWorkflows()` to reconcile eligible committed events against receipts. A missed trigger is offered again with the same assignment ID. The separate `pikkuIncidentRecovery` schedule checks deadlines and runs provider jobs. A broken application handler cannot consume a provider job. Keep `pikku:workflow:` reserved for internal destinations.

Forward both callback arguments unchanged to the server's `rpc.startWorkflow`. The assignment ID is the workflow run ID, so a lost start receipt can be retried on a durable workflow service. A new start checks the name and graph hash against the installed workflow. A retry of an existing run checks the stored version and trigger origin, so a lost receipt can still be recovered after deployment. A different run ID requires reconciliation. A delivered workflow receipt confirms handoff. Inspect the referenced workflow run for step failures and completion. Use the assignment ID to deduplicate external effects in each step. See the [executable example](../verifiers/telemetry-sinks/src/response.ts).

## Delivery and operations

New lifecycle events carry `schemaVersion: 1`. The opaque `scopeRef` identifies one persisted group, including its tenant, subject and type. Each committed change has a `causationId` shared by all events from that write. Commands retain that reference in the store alongside their idempotency receipt. Neither reference grants access. Deduplicate events on `id`, since one change can produce several events. Use `aggregateId` with `version` for the issue or incident, `episode` for the incident sequence (null on issue events), `policyVersion` for the originating policy and `at` for the event time in epoch milliseconds. Unversioned history from earlier previews has no reliable causation record. Keep it as historical evidence and skip it in versioned consumers.

When a provider explicitly refuses an event, return `{ status: 'rejected', retryable: true, retryAfterMs: 120000 }` for a temporary refusal or `{ status: 'rejected', retryable: false }` for a permanent one. Only use these results if the provider did not accept the event. The manager preserves the delivery ID, applies bounded backoff with jitter and respects the provider cooldown even after a manual replay. A rejected request stops after five attempts. A permanent refusal stops on the first attempt. Throw on a timeout, uncertain outcome or missing receipt. A non-idempotent destination then requires reconciliation before replay.

Set `paging: true` on a sink that interrupts an on-call responder. `createIncidentMessageSink` sets this automatically. Subscribe to both declaration and escalation to receive a page at the new severity. At dispatch, including after a restart or reviewed replay, Pikku skips a page if the incident is acknowledged, closed or at a different severity. It also skips an acknowledgement for a superseded level. These decisions leave an `obsolete` receipt. An unrelated version change such as a fix request does not invalidate a page. An already started network request cannot be recalled.

Leave `paging` unset for systems that require a case to be created before accepting lifecycle updates. Keep the destination ID stable. A queued page retains its checks even if a later deployment omits the flag.

Sinks register a stable destination ID and a map of qualified types to lifecycle events. The write callback gets a redacted-by-the-host event and a stable delivery ID. Return an optional provider reference. Enqueue only authorized destinations and recheck egress permissions in the adapter. The principal ID and reason may contain sensitive text. Filter fields before forwarding anything.

State changes, command receipts and pending assignments share an optimistic compare-and-set. Use `commandId`, `expectedVersion` and a reason for commands. An identical retry returns the saved result. A reused ID with different input, a stale version or a transition the current state disallows raises `ConflictError` (409). Reload the item before deciding whether to submit a new command. Invalid page cursors and expired ignore deadlines raise `BadRequestError` (400).

Leases expire after one minute. Transient retries back off for 5 seconds, 30 seconds, 2 minutes and 10 minutes. Automatic replay after an uncertain send requires an explicit `idempotent: true` guarantee on the original and current sink. Keep a destination ID bound to one provider and deduplication domain. Reconcile an unknown outcome with the provider before calling `retry(id, { principalId, reason })`. Inspect `deliveryHistory()`, `deliveries()` and `history()` for receipts and outstanding obligations. Monitor unsent age, failed destinations and ingestion lag independently.

`KyselyIncidentStore` keeps a group's issues, incidents, events, receipts, commands and outcomes in small chunks. A write stores the chunks that changed, so its size does not grow with the group. A read still loads the whole group. Outcomes expire after 24 hours, and nothing else is removed. High-volume installations need capacity tests, history archival and deletion policies. The built-in catalog and sample retention do not establish throughput or a retention SLA. Validate each provider’s idempotency, privacy and reconciliation behavior before allowing live delivery.
