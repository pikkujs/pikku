---
'@pikku/core': patch
'@pikku/queue-nats': patch
---

`registerQueueWorkers` keeps the error of a queue that failed to register on that queue's result (`registrationError`), and `failedQueueRegistrations` lists them. `natsLifecycle.registerQueues` returns the result.
