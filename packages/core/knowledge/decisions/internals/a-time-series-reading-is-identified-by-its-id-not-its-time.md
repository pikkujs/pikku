---
type: decision
title: A time series reading is identified by its id, not its time
description: Readings are ordered by time then id in code point order, a repeated id is ignored, and windows are aligned to the epoch
tags: core, time-series, services
---

# A time series reading is identified by its id, not its time

Two sensors can report in the same millisecond, and a client that lost a
response sends the same reading again. Time cannot tell those apart, so the id
does. A repeated id stores nothing: letting the last write win would let a late
retry overwrite a correction, and would make the stored count depend on
delivery order.

Every provider orders by `(at, id)`, comparing ids by code point. A database
collation orders letters differently from JavaScript, which would change which
reading is latest when a deployment changes provider. Generated ids start with
a process-monotonic time so readings made in one millisecond keep their order.
Nothing orders them across processes.

Values are numbers or text. A missing measurement is the absence of a reading,
so `null` and non-finite numbers are refused; a provider cannot total them
alike.

Windows are fixed lengths aligned to the epoch, so two queries over different
ranges agree on where an hour starts. Calendar units would need a time zone and
daylight saving rules in every provider. A range never truncates unless the
caller gives a limit. A window end must be a safe integer in milliseconds.
Even when the start and width are valid individually, their sum can lose
precision and collapse two adjacent boundaries. The query then raises a
`RangeError`.

Writing takes a scope and reading can be handed out alone through `reader`,
which holds no write method at runtime as well as in its type.
