---
type: decision
title: workflow.waitFor is steps and sleeps with a fixed attempt count, and a timeout is a result
description: waitFor makes attempt n a step '<name> #n' and the pause after it a durable sleep '<name> #n wait'; the number of attempts comes from every and timeout, not the clock, and a timeout returns { timedOut: true } instead of throwing
tags: workflow
---

# workflow.waitFor is steps and sleeps with a fixed attempt count

Decided 2026-12-11 (DEV-258), for the control plane's wait loops
(`for (const i of [...Array(N).keys()]) { check; if (done) break; sleep }`),
which the DSL cannot express.

`waitFor(name, { check, input, until, every, timeout })` (`workflow-wire.ts`)
calls the `check` RPC as step `<name> #<n>`, tests `until` on its result, and
otherwise sleeps `<name> #<n> wait` before the next attempt. Every piece is an
ordinary memoised step or durable sleep, so a wait holds no worker, survives a
crash at the attempt it reached, and replays without calling `check` again.

```decision
chosen: Attempts at 0, every, 2 x every, ... while within timeout, so
  floor(timeout / every) + 1 of them, fixed by the options. A timeout returns
  { timedOut: true, result: <last result>, attempts } instead of throwing.
rules-out:
  - A deadline read from the clock: a replay would see a different time and
    could make a different number of attempts
  - Throwing on timeout: every caller in the control plane does something on
    timeout (clean up, report failed), and a throw would force try/catch on each
  - A runner-level wait node: the wire already gives memoised steps and durable
    sleeps, and the graph interpreter calls the wire
because: A count fixed by the options is the same on every replay, and a
  result keeps the timeout branch an ordinary if.
```

A signal (something outside waking the run) is a separate wake source for the
same shape, later.
