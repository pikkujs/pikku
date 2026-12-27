---
name: pikku-incidents
description: >-
  Group runtime failures, declare incidents, route human response and verify recovery with defineIncidentPolicy, defineIssue, IncidentManager and scaffold.incidents.
installGroups: [core]
---

# Issues and incidents

Start with a trusted source of terminal outcomes. Use the same operation ID for retries. Separate projects, stages and hosted tenants before calculating counts. Derive identity from authenticated services. Give a policy a descriptive name and export it as a stable identifier.

```ts snippet:incidentPolicy

```

Set `incidentPolicy: [rapidFailures]` on a function. Keep definitions literal for inspection. Pass the inspected function’s `incidentPolicy` map to the manager as `policies`. A single failure creates an issue. Threshold rules decide when a response is due. Single rolling counts work with partial coverage. Sustained counts, rate, latency and healthy windows need complete coverage.

```ts snippet:incidentManager

```

For production supply a durable store such as `KyselyIncidentStore`. Enable `scaffold.incidents` and provide an `incidentHost` in singleton services. Bind grants to current membership, project, stage, tenant, subject and action. The host repeats the grant lookup after each read for a direct command, including write retries. Keep that lookup read-only and check current membership every time. A different tenant or group cannot inherit the in-flight command. This example only permits one reader.

```ts snippet:incidentHost

```

By default the incident scaffold keeps RPCs internal. Use `scaffold.incidents.expose` for public RPC and `scaffold.incidents.mcp` for list/get tools. Expect the host to check current membership both before and after each read, including paginated requests. Direct mutations require `pikku:incidents:direct` alongside the action scope. Enable `mcpCommands` only with a trusted, read-only `IncidentConfirmationLookup` as the fourth argument to `createIncidentHost`. Store the exact human-approved action, subject, partition, target, version, principal, reason, expiry and any severity in an immutable record. The caller supplies its opaque ID. Require the action scope and the matching `pikku:incidentTools:<action>` grant. Keep direct command privileges, responder roles and ancestor grants away from clients that need confirmation. Check revocation on each lookup. Approval of a request does not authorize spending or implementation.

Read issues and incidents in latest-activity order. Pass `nextCursor` unchanged as `cursor` on the same scoped list. Each call checks access again. Use a page size of 1–100 with `limit` (default 25). Refresh from the beginning for newly active records.

For a terminal outcome call `manager.issues.report(fact)`. Keep both the event ID and the operation ID stable across retries. A conflicting event ID, a changed terminal result or an invalid duration rejects the entire batch.

For a single finding use a trusted producer with a manager scoped to the partition and qualified issue type. Call `manager.issues.report(definition, { eventId, occurredAt, data })` with an opaque ID and a timestamp in epoch milliseconds. A newer complete check supersedes an older event. Report receipts survive restarts. Keep partitions within 4,096 reports per rolling day in the reference store.

Use a scheduled producer for a partitioned domain check. Pass its results to `manager.reconcile`. Empty complete snapshots count toward recovery. Record an unsuccessful check with `complete: false`. Use a separate manager per deadline generation with `expect` and `fulfil`.

```ts snippet:warehouseIssue

```

Consume version 1 lifecycle events by `id`. A single write can emit several events sharing one `causationId`. Use the opaque `scopeRef` for correlation and enforce permissions against the actual manager scope.

Register destinations in `IncidentSinks`. Set `paging: true` for on-call alerts and subscribe to declaration and escalation. This suppresses stale pages after acknowledgement or a severity change. Leave the flag unset for case creation and updates. Deduplicate on the delivery ID at the receiving service. Set `idempotent: false` for providers without that guarantee and reconcile ambiguous outcomes before replay. Do not send raw logs, credentials or sensitive operator notes. Keep inference optional and require a hard billing ceiling before dispatch.

Use `issues.requestInvestigation` on an open issue without an active incident. Check the original request is current before starting work. Automatic reviews also require a current investigation decision. A declaration supersedes queued investigations even if the incident later closes. Match issue subscriptions to the event type, which may differ from the group type.

## Application workflows

Use the generated `incidentEvents` source with `wireTriggerSource` input `{ event, type }` and a matching `wireTrigger` name. Configure a separate grant in the third argument of `createIncidentHost`. Check the scoped service identity, name and filter. Return `{ since: grant.effectiveAt, workflow: { name: 'requestRestock', graphHash: grant.graphHash } }` from a stored grant or `undefined` to deny. Persist the generated graph hash at approval time. Drain existing work before replacing the grant. A missing or changed version blocks old assignments. Run the trigger service with the `pikkuIncidentWorkflows` scheduler.

In the internal sessionless handler call `incidentHost.handoff(name, assignmentId, (input, options) => rpc.startWorkflow('requestRestock', input, options))`. Forward the options so retries reuse the same workflow run. Use an internal workflow with `auth: false`. Inside a sessionless step, reload the authorized event with `incidentHost.assignment(name, assignmentId)`. Recheck action permissions and deduplicate side effects on the assignment ID. Monitor the workflow run after handoff. No external provider is required.

## Threshold revisions

Give each rule one metric. A count rule cannot enforce a denominator. For that use `errorRate` and `minRequests`. Use a positive rate at basis-point precision. Validate host recovery defaults before startup and require at least one healthy request in each window. Review any saved malformed recovery condition manually.

Build previews with `applyIncidentThreshold` and an isolated store without delivery. Keep approved threshold changes in the host. Pass the base policies and ordered `thresholdRevisions` to the manager on every run. Only an eligible outcome on or after the revision's effective time can activate it. Existing samples in the window still count. Verify the match's `thresholdVersion` and enforce scope, spending limits and revision checks before accepting any change.

## Monitoring stored HTTP outcomes

By default, `readIncidentFailures` scans requests that started in the past minute. To catch slow failures, pass `{ now, startLookbackMs: 600_000 }`. This scans starts up to ten minutes old for requests that finished in the past minute. First ensure the store applies the half-open `rootSpans` filter `completed` to end times before limiting rows. Earlier starts and writes delayed beyond the completion window can still be missed. Treat truncated reads as incomplete.

Call `readIncidentFailures(telemetryStore, { project, stage }, { now })` from a scheduled worker. It reads a rolling minute of HTTP root spans with explicit 5xx status, including returned errors. Use a scope-bound store and the optional `accept` predicate to enforce producer provenance. Resolve a manager for each returned group using the authenticated scope, subject and tenant ID. Submit its ordered facts to `reportBatch` in chunks of at most 1,000. Overlap reads so delayed writes can arrive during the next pass. The manager deduplicates replayed operations. Alert on read errors and `truncated` results. A store read only supplies positive evidence and cannot verify recovery.

To evaluate complete windows, use `readIncidentRecovery(store, scope, {now, until, producers, accept})` with an independently maintained roster of all active producer instances. Only accept authenticated, unsampled terminal HTTP roots. Assign a unique `pikku.outcome.producer` per boot and increment `pikku.outcome.sequence` synchronously at completion before any export or sampling. Keep completion timestamps nondecreasing. Include 4xx responses in the sequence. They do not contribute healthy traffic. Each instance must report on both sides of the required interval. Never infer the roster from returned rows.

For a single-process managed Pikku runtime, set `PIKKU_OTLP_OUTCOME_PRODUCER` to a fresh opaque ID on each launch. The runtime stamps recorded HTTP roots in completion order before export. Keep the ID alongside the deployment in the supervisor. Only enable verification for unsampled, fully recorded traffic from a known active launch. Stop verification when a process is adopted without its launch ID.

Pass the returned evidence to `manager.advanceFromTelemetry(evidence)` after reporting faults. Include active groups and any subject with rate, sustained or latency rules, even if all its requests succeeded. Each complete window needs a proven start and exclusive end. The duration of successful operations determines p95. Use `manager.advance(until, false)` on missing evidence. The ten-minute read is bounded and the exclusive end must be within the last minute. Configure recovery windows that fit inside the proven history. A newer fault, a missing producer, a saturated read or incomplete windows keep the incident open.

For relative latency, `usesLatencyHistory(when)` accepts three consecutive five-minute p95 windows with a baseline multiple and at least 100 successes per window. Set `latencyCoverage` to the current trusted roster revision and rotate it on deployment or coverage changes. Save covered snapshots even before an issue exists. Require 24 clean windows in the preceding seven days. Replay the latest interval with `previewIncidentLatency` in an isolated store. Other relative rules require a trusted `baselineMs`. Never configure both sources.

Use `createIncidentMessageSink` for routed messages. Its `data` function maps an event to the typed message input. Supply a scoped sender with durable idempotency and use the returned message delivery reference for per-recipient status. Do not equate provider acceptance with human acknowledgement. Keep native incident lifecycle sinks for providers that synchronize incidents.
