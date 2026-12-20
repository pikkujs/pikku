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

Set `incidentPolicy: [rapidFailures]` on a function. Keep definitions literal for inspection. Pass the inspected function’s `incidentPolicy` map to the manager as `policies`. A single failure creates an issue. Threshold rules decide when a response is due. Count rules work with partial coverage. Rate, latency and healthy windows need complete coverage.

```ts snippet:incidentManager
```

For production supply a durable store such as `KyselyIncidentStore`. Enable `scaffold.incidents` and provide an `incidentHost` in singleton services. Bind grants to current membership, project, stage, tenant, subject and action. This example only permits one reader.

```ts snippet:incidentHost
```

Use a scheduled producer for a partitioned domain check. Pass its results to `manager.reconcile`. Empty complete snapshots count toward recovery. Record an unsuccessful check with `complete: false`. Use a separate manager per deadline generation with `expect` and `fulfil`.

```ts snippet:warehouseIssue
```

Register destinations in `IncidentSinks`. Deduplicate on the delivery ID at the receiving service. Set `idempotent: false` for providers without that guarantee and reconcile ambiguous outcomes before replay. Do not send raw logs, credentials or sensitive operator notes. Keep inference optional and require a hard billing ceiling before dispatch.

## Monitoring stored HTTP outcomes

Call `readIncidentFailures(telemetryStore, { project, stage }, { now })` from a scheduled worker. It reads a rolling minute of HTTP root spans with explicit 5xx status, including returned errors. Use a scope-bound store and the optional `accept` predicate to enforce producer provenance. Resolve a manager for each returned group using the authenticated scope, subject and tenant ID. Submit its ordered facts to `reportBatch` in chunks of at most 1,000. Overlap reads so delayed writes can arrive during the next pass. The manager deduplicates replayed operations. Alert on read errors and `truncated` results. A store read only supplies positive evidence and cannot verify recovery.
