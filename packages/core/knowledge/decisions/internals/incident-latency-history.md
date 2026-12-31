---
type: decision
title: Incident latency uses covered intervals
description: A moving baseline that learns from an outage can make a sustained slowdown disappear.
tags: core, incidents, telemetry
---

# Incident latency uses covered intervals

The bounded HTTP reader proves ten minutes at most. A sustained latency rule needs three separate five-minute intervals plus a reference from the preceding week. Keep the latest three summaries and at most 2,019 five-minute observations in the group snapshot. Each interval comes from a verified read. This preserves restart and compare-and-set semantics without retaining successful requests. The store must accept snapshots before the first issue.

Only complete, fault-free windows with a positive p95 and at least 100 successes contribute to the reference. Exclude the three evaluation windows, require 24 earlier observations and freeze the median during degradation. A new roster or policy version starts a fresh history. A gap breaks the streak. A conflicting repeat invalidates that bucket. Clearing the incident discards its streak. The host owns retention and deletion of inactive group snapshots.

A covered read must agree with the duration of a previously reported operation, including whether the duration was present. A conflict leaves recovery unknown. A later consistent window can verify recovery. The [latency regression](../../../test/incidents/latency.test.ts) exercises both outcomes.
