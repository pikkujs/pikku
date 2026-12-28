---
type: decision
title: Webhook delivery history records every attempt, best effort
description: The webhook worker persists each attempt before it throws, and a failure to persist is logged rather than allowed to mask the delivery result
tags: services
---

# Webhook delivery history records every attempt, best effort

`pikkuWebhookWorkerFunc` (`packages/core/src/services/queue-webhook-service.ts`)
POSTs the delivery, then — when the job carries a `deliveryId` — calls
`webhookService.recordAttempt` with the outcome _before_ throwing on a non-2xx.
The throw is what makes the queue retry, so recording first is the only way the
console's delivery history shows every try rather than just the final one.

A store-backed service sets `deliveryId` when it queues a delivery. A different
worker may process the job after a restart or a configuration change. The
queue-only worker inherits `WebhookService.recordAttempt`, which throws
`NotImplementedError` before it returns a promise. A store can also reject its
promise once a write has started.

Keep the call and the `await` inside the same `try` block and log either failure
with the delivery ID. After a successful POST a history error would otherwise
send the same payload again. After a failed POST the queue needs the original
delivery error to explain why it retried.
