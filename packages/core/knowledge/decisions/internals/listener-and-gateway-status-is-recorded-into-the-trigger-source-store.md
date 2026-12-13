---
type: decision
title: Listener and gateway status is recorded into the trigger source store, in its own tables, and coalesced
description: The trigger runner and gateway runner write started, last-fired, last-message, verified and refused facts through optional TriggerSourceStore methods, at most one lastFiredAt/lastMessageAt write per 30 seconds, last writer wins, and nothing at all with no store
tags: trigger, gateway, services
---

# Listener and gateway status is recorded into the trigger source store, in its own tables, and coalesced

Studio's Triggers and Chat screens need to say whether a `wireTriggerSource`
listener is running and when it last fired, and whether a gateway's handshake
ever succeeded, when it last accepted a message and what it last refused.
Nothing recorded that. The runners now do, through
`packages/core/src/services/runtime-status-recorder.ts`.

**Where state lives.** In the app's `triggerSourceStore`, the one store that
already holds per-source runtime facts. `TriggerSourceStore` gains four optional
methods (`recordListenerStatus`, `listListenerStatuses`, `recordGatewayStatus`,
`listGatewayStatuses`); a store that implements none of them, or an app with no
store, gets no recorder (`runtimeStatusFor` returns `undefined`) and the runners
behave exactly as before. `InMemoryTriggerSourceStore` and
`KyselyTriggerSourceStore` implement them. The status is two new tables
(`pikku_listener_status`, `pikku_gateway_status`) in a separate `runtime-status`
schema, not new rows or columns on `pikku_trigger_source`.

**Why not a `listener` kind in `pikku_trigger_source`.** Its rows are webhook
registrations with an `enabled` flag, a `declared` flag and a provider `state`;
`listTriggerSources`, reconcile, teardown and `admin:triggerSourceList` all
read every row and would have to learn to skip the new kind, and an old Studio
typed against `TriggerSourceRow` would render a listener as a webhook. A
gateway is not a trigger source at all. Separate tables leave the webhook rows
and the existing admin route untouched, and need no `ALTER TABLE`.

**Where it is written.** `PikkuTriggerService` records the start (in
`setupTriggerInstance`: `running` with `startedAt`, or `failed` with the throw),
each firing (`onTriggerFire`) and the stop (`stopped`, or `failed` when the
teardown throws), so every subclass inherits it. The gateway runner records a
verification where `verifyWebhook` succeeds (GET challenge or POST handshake), a
refusal where the verify handler fails, and wraps the middleware-plus-handler
chain of a webhook, websocket and listener gateway: a 401 or 403 (judged by
`getErrorResponse`, so a custom error registered with that status counts) is
`rejected` with its message, anything else, including a handler that failed, is
an accepted message.

**Debounce.** `lastFiredAt` and `lastMessageAt` are the only per-event writes.
The first in a 30-second window (`RUNTIME_STATUS_DEBOUNCE_MS`) is written at
once; later ones keep only the newest time and are written when the window ends
by an `unref`'d timer, and `stop()` flushes what is held. Start, stop, error,
verification and refusal are rare and written immediately. Each write patches
only its own columns, so `lastFiredAt` never overwrites `state`.

**Failure.** A write that throws is swallowed and warned about once; a store
that is down cannot stop a trigger starting or a message being handled.
`KyselyTriggerSourceStore.init` checks the two tables separately from
`pikku_trigger_source`: an app that has upgraded but not yet run
`pikku db migrate` keeps its webhook sources and records no status.

**Several instances.** Last writer wins. Two instances of the same listener
(which `local-trigger-and-gateway-services-assume-a-single-process.md` already
rules out) overwrite each other's `state` and times; the recorder keeps no
cross-process view, and the status is "what some instance last wrote".

**What this rules out:** a write per event, a status read that fails the app
when the store lacks the methods, and putting listener or gateway rows in the
webhook table.
