---
type: decision
title: A workflow step name repeated in one run gets an ordinal suffix, and the first reach stays bare
description: Each call takes the first free key in replay order, including when a literal name matches a generated suffix
tags: workflow
---

# A workflow step name repeated in one run gets an ordinal suffix, and the first reach stays bare

`nextStepKey` in `workflow-run-contexts.ts` allocates the first free key in
the sequence `name`, `name#1`, `name#2`. A generated key also reserves that
literal spelling. For calls named `A`, `A`, `A#1`, the third call gets
`A#1#1`. For `A#1`, `A`, `A`, the last call skips to `A#2`. Only a call
that previously collided changes key. Each pass reserves keys in call order
so previously persisted rows can still be found during replay.

The counters live in `RunContext.ordinals` and are reset
by `beginReplay` on every orchestrator tick. That reset is what makes the keys
deterministic: given a deterministic workflow body, the second replay assigns
exactly the same key to the same reach and therefore finds the cached row rather
than minting `name#1` for a step that already succeeded. `nextStepKey` also
records the key it just produced as `RunContext.lastStep`, which is how the next
step learns its predecessor (`fromStepName`).

Graph runs use the same convention for cycle revisits, and
`stripInstanceOrdinal` / `executeWorkflowStep` map `node#N` back to the logical
node id, which is not a literal key in the graph's `nodes` map.

**What this rules out:** suffixing every first reach (it re-keys every step of
every existing run), advancing the ordinal counters anywhere other than a fresh
replay pass, deriving step keys from a non-deterministic source, or treating a
physical step key as a graph node id without stripping the ordinal.
