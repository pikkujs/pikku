---
type: decision
title: A queue that fails to register is reported, not thrown
description: registerQueueWorkers still registers the rest and still returns the validation record; the failure rides on that queue's entry as registrationError
tags: queue
---

# A queue that fails to register is reported, not thrown

`registerQueueWorkers` logs a worker whose registration throws and carries on, so
one bad queue does not stop the others. The error used to be only in the log, so
a caller (`natsLifecycle.registerQueues`) could not tell.

The error is now set on that queue's `ConfigValidationResult` as
`registrationError`, and `failedQueueRegistrations(result)` lists
`{ queue, error }`.

**What this rules out:**

- Throwing from `registerQueueWorkers`: a queue that cannot attach (a missing
  JetStream consumer permission, say) would stop every queue after it, which is
  the behaviour the catch exists to avoid.
- Adding a `failures` key to the returned record: the record is keyed by queue
  name, and every adapter and caller that iterates it would see a queue called
  `failures`. A field on the existing value breaks nobody.
