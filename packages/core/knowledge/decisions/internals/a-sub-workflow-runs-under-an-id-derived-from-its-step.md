---
type: decision
title: A sub-workflow runs under an id derived from its step
tags: workflow
---

# A sub-workflow runs under an id derived from its step

The id is `<parentRunId>~<stepName>~child~<n>` (no colons: stores split step keys on them). `childRunIdForStep` probes
n = 1, 2, ... until it finds no run, and returns the latest existing one if it
is running or completed (a failed, cancelled or compensated one is not reused),
else the next number. All four child-start sites (DSL inline and queued, graph
inline and queued) start under it, and `startWorkflow` returns an existing run
under that id instead of creating another.

Keyed on the step's name, not `stepId`: kysely keeps one `stepId` across
attempts, but in-memory mints a new one for each retried attempt, so a lease
takeover would compute a new id and start a second sub-workflow. Keying on
`parentRunId + stepName + attempt` fails the same way, because a takeover bumps
the attempt count; hence "latest unless it failed" rather than a fixed attempt.

A queued start that finds its sub-workflow already settled reads the outcome
itself rather than waiting: nothing else would resume the parent.

Costs one `getRunSteps` and at most `retries + 1` `getRun` reads per child
start. Cut-off starts are now adopted, but a link that was never recorded is
still not what replay reads: replay still looks at `childRunId` on the step.
