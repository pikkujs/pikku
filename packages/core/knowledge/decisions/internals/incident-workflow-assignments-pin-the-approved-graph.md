---
type: decision
title: Incident workflow assignments pin the approved graph
description: A deployment can replace the workflow behind a trigger before a queued assignment reaches its first start.
tags: core, incidents, workflows
---

# Incident workflow assignments pin the approved graph

The workflow service remembers the graph of an existing run. A committed incident can wait through several deployments before any run exists. A trigger name alone would let the next implementation inherit pending authority.

Store the approved workflow name and graph hash with the assignment and its delivery receipt. Recheck the grant on handoff and every envelope read. The workflow service checks the installed version on creation. On a lost start receipt, compare the stored run and trigger origin instead. This lets a retry find the original run after an upgrade without starting the replacement.

An existing run check alone cannot protect concurrent callers. Both can see an empty slot. The in-memory store rejects an occupied ID at insertion, just as a durable store must claim the ID atomically. A caller can retry with the same ID to recover the winner.
