---
type: decision
title: Listener and messaging status is recorded into the trigger source store, in its own tables, and coalesced
description: The trigger runner and messaging runner write started, last-fired, last-message, verified and refused facts through optional TriggerSourceStore methods, repeated facts at most once per 30 seconds, one write out per source, the newest start owning the state, and nothing at all with no store
tags: trigger, messaging, services
---

# Listener and messaging status is recorded into the trigger source store, in its own tables, and coalesced

Studio's Triggers and Chat screens need to say whether a `wireTriggerSource`
listener is running and when it last fired, and whether a messaging registration's handshake
ever succeeded, when it last accepted a message and what it last refused.
Nothing recorded that. The runners now do, through
`packages/core/src/services/runtime-status-recorder.ts`.

**Where state lives.** In the app's `triggerSourceStore`, the one store that
already holds per-source runtime facts. `TriggerSourceStore` gains four optional
methods (`recordListenerStatus`, `listListenerStatuses`, `recordMessagingStatus`,
`listMessagingStatuses`); a store that implements none of them, or an app with no
store, gets no recorder (`runtimeStatusFor` returns `undefined`) and the runners
behave exactly as before. `InMemoryTriggerSourceStore` and
`KyselyTriggerSourceStore` implement them. The status is two new tables
(`pikku_listener_status`, `pikku_messaging_status`) in a separate `runtime-status`
schema, not new rows or columns on `pikku_trigger_source`.

**Why not a `listener` kind in `pikku_trigger_source`.** Its rows are webhook
registrations with an `enabled` flag, a `declared` flag and a provider `state`;
`listTriggerSources`, reconcile, teardown and `admin:triggerSourceList` all
read every row and would have to learn to skip the new kind, and an old Studio
typed against `TriggerSourceRow` would render a listener as a webhook. A
messaging is not a trigger source at all. Separate tables leave the webhook rows
and the existing admin route untouched, and need no `ALTER TABLE`.

**Where it is written.** `PikkuTriggerService` records the start (in
`setupTriggerInstance`: `running` with `startedAt`, or `failed` with the throw),
each firing (`onTriggerFire`) and the stop (`stopped`, or `failed` when the
teardown throws), so every subclass inherits it. The messaging runner records a
verification where `verifyWebhook` succeeds (GET challenge or POST handshake), a
refusal where the verify handler fails, and wraps the middleware-plus-handler
chain for every inbound transport. A 401 or 403 (judged by
`getErrorResponse`, so a custom error registered with that status counts) is
`rejected` with its message, anything else, including a handler that failed, is
an accepted message.

**Debounce.** `lastFiredAt`, `lastMessageAt`, `verifiedAt` and `rejected` are
the per-event writes. The first in a 30-second window
(`RUNTIME_STATUS_DEBOUNCE_MS`) is written at once; later ones keep only the
newest value and are written when the window ends by an `unref`'d timer, or by
the next event if the platform dropped the timer, and `stop()` flushes what is
held. Start, stop and failure are rare and written immediately.

**One merged patch, one write out.** Each source holds a single pending patch
and has at most one write in flight. That keeps its writes in order and bounds
memory by the number of wired sources, with no queue or global cap that one
stalled source could fill for the rest. A write that fails or gets no answer in
10 seconds puts its values back under the pending patch for the next window.

**Failure.** A failed write is warned about once; a store that is down cannot
stop a trigger starting or a message being handled. A firing restates `running`
with the start it belongs to, so a start the store missed is repaired.
`KyselyTriggerSourceStore.init` checks the two tables separately from
`pikku_trigger_source`: an app that has upgraded but not yet run
`pikku db migrate` keeps its webhook sources and records no status.

**Several processes.** Two instances of one listener are already ruled out by
`local-trigger-and-messaging-services-assume-a-single-process.md`, but a rolling
restart of a single instance still overlaps. So the newest start owns the row:
every `state` a running listener sends carries its `startedAt`, and a store
ignores the lifecycle fields of one older than the start or error it holds. Otherwise the old
process's `stopped` would land on the new one's `running` and stay there.

**What this rules out:** a write per event, a status read that fails the app
when the store lacks the methods, and putting listener or messaging rows in the
webhook table.
