---
type: decision
title: An app or a host creates NATS
description: 'connectNats puts a stage on its own JetStream stream as a restricted user, called by the app in pikkuServices or by the host through @pikku/queue-nats/platform-services; it fails closed without its credentials, and for the host module an absent NATS_URL means no broker'
tags: [nats, deploy, standalone, permissions]
---

# An app or a host creates NATS

`@pikku/queue-nats` is a plain library. An app calls `connectNats(logger, env)`
in `pikkuServices` and returns all three services it gives back: `queueService`
and `schedulerService` replace the ones the entry passed in (list both under
`allowShadowedServices` in `pikku.config.json`), and `natsLifecycle` is added to
the app's `SingletonServices`.

- Queue workers are consumed only after
  `natsLifecycle.registerQueues(logger)`, which the app calls from
  `pikkuServerLifecycle`'s `beforeStart`. Without that call jobs are enqueued
  and never run.
- Return `natsLifecycle` last. `stopSingletonServices` stops services in reverse
  order, so jobs in flight drain while the database and the logger are still up.
- The standalone verifier proves the drain on SIGTERM.

## Or the host provides it

An app with no NATS code gets it from the host:
`--platformServices @pikku/queue-nats/platform-services` on a standalone build.
That module is a thin wrapper over `connectNats`, so the connection logic exists
once.

- **Absent `NATS_URL` means no broker.** The module returns nothing and the
  build keeps its in-memory queue and scheduler, so one artifact runs on a stage
  with a broker and anywhere without one. With `NATS_URL` set it is
  `connectNats`: any other variable missing refuses to start, as below. This
  refines "no in-memory fallback" for the host module only; `connectNats` itself
  still refuses a missing `NATS_URL`.
- Its `serverLifecycle` calls `registerQueues` in `afterStart`: after the
  singletons exist (a job already waiting on the stream would otherwise run into
  a runtime with none) and after the app's own `beforeStart`. In `beforeStop` it
  calls `natsLifecycle.drain()`. The drain cannot be left to `stop()`: a host's
  services come first in `singletonServices`, so `natsLifecycle` and the
  scheduler stop after the app's own services, and a draining job or fire would
  use a closed database, fail and be redelivered. `drain` is optional on the
  `NatsLifecycle` type, so a hand-made one still fits.

### What the drain waits for, and what it does not

- `drain()` stops the queue consumers and the recurring-task consumer from
  pulling, then waits for the handlers already running, both at once, for at
  most 10 seconds (`DRAIN_TIMEOUT_MS` in `nats-service.ts`).
- If the time runs out it warns (the queues still busy, or that recurring tasks
  were still running) and returns anyway. Those handlers keep running in the
  background; shutdown does not wait for them.
- `stop()` calls `drain()` again, which finds no consumers left and returns at
  once without waiting for those handlers. It then closes the factory: the
  scheduler and workers stop and the connection drains (pending acks and
  publishes flush) and closes. A handler that finishes before then still acks;
  one still running when the connection closes cannot.
- A message left unacked is redelivered after `ack_wait`: the worker's
  `lockDuration`, 15 minutes by default, and 15 minutes for recurring fires. So
  a job or fire that outlives the 10 seconds may run twice, and a shutdown never
  takes more than about 10 seconds for the drain however long a job is.
- Without a prior `drain()` (an app that calls `connectNats` itself and lets
  `stopSingletonServices` stop it), `stop()` does the same 10-second drain
  first.

- `@pikku/cli` depends on `@pikku/queue-nats`, so a project that installs the
  CLI from npm can name the module without listing it. A compiled `pikku`
  binary cannot: the project lists `@pikku/queue-nats` itself.
- An app that also calls `connectNats` itself while the host names the module
  opens two connections and registers its workers twice; its own
  `queueService` wins, with the usual warning. A host should not pass the module
  to such an app.
- `verifiers/deploy-standalone-nats/test-host.ts` proves all of this against a
  real nats-server.

## One stream per stage

Whoever runs the broker creates, up front, one stream per stage:
`pikku_<project>_<stage>` (always derived; there is no override), subjects `pikku.<project>.<stage>.>`,
workqueue, `allow_msg_schedules`. The factory runs in `attachToStream` mode: it
only reads the stream and refuses one that is missing, does not cover the
stage's subjects, is not workqueue or has schedules off. It never creates or
updates it. `streamConfig` in `verifiers/deploy-standalone-nats/broker.ts` is
the config to reuse.

- Needs `NATS_URL`, `NATS_USER`, `NATS_PASSWORD`, `PIKKU_PROJECT`,
  `PIKKU_STAGE`. Any one missing, or a project or stage that is not
  `[a-z0-9]+(-[a-z0-9]+)*` (at most 63), refuses to start. No anonymous
  connection, no in-memory fallback.
- Subjects are `pikku.<project>.<stage>.<queue>`; schedules sit at
  `pikku.<project>.<stage>._schedule.<queue>.<task>`.
- The stream name joins project and stage with `_`, which the token rule
  forbids inside them, so `a-b`+`c` and `a`+`b-c` name different streams.
  Consumers use the library default names; the old `<project>_<stage>_` consumer
  prefix and its exact-name scoping are gone.
- Reply inboxes use `_INBOX.<project>.<stage>`.
- `connectNats` returns `natsLifecycle`, not the factory. Its `stop()`, called by
  `stopSingletonServices`, drains the workers (10s), then closes the connection.

## Permissions

Everything is scoped by the stage's stream name or subject prefix, so the list
does not depend on the app's queues (one `wf-orchestrator-<workflow>` per
workflow just works). Publish: `pikku.<p>.<s>.>`, `$JS.API.STREAM.INFO.<stream>`,
`$JS.API.STREAM.PURGE.<stream>`, `$JS.API.STREAM.MSG.GET.<stream>`,
`$JS.API.CONSUMER.CREATE.<stream>.>`, `$JS.API.CONSUMER.INFO.<stream>.>`,
`$JS.API.CONSUMER.MSG.NEXT.<stream>.>`, `$JS.ACK.<stream>.>`. Subscribe:
`_INBOX.<p>.<s>.>`. Not granted: stream create/update/delete, consumer delete,
`$JS.API.INFO`, stream list, anything on another stream.

Purge and message get are now safe to grant: the stream holds only the stage's
own subjects, so the worst a stage can do is purge its own queue. The scheduler
prunes orphaned schedules with a filtered purge again (the retire-by-republish
path is removed), and `getTask`/`getAllTasks` work.

The cross-stage schedule-target hole is closed: a schedule whose
`Nats-Schedule-Target` is outside the stream's subjects is refused by the server
("message schedules target is invalid"), and stage A cannot read B's stream
info, so no subject names or counts leak.

Removing a stage means dropping its user (reload) and deleting its stream;
dropping the user alone leaves the stream with its messages and consumers.

## Known limits

- Workflows are not covered. The in-memory workflow service keeps working next
  to NATS (its queue workers register on NATS, verified with a sleep step) but
  is not durable; durable needs workflowService, workflowRunService and
  leaseService on SQLite.
- An app that does not call `connectNats`, built without the host module, keeps
  the in-memory queue and scheduler.

## Broker operations, measured on nats-server 2.15.2

Proven by `verifiers/deploy-standalone-nats/test-reload.ts` against a real
server with the users in an `include`d file and `--signal reload=<pidfile>`.

- A reload that leaves a stage's user alone keeps its connection (same
  connection id) and an in-flight job finishes. Changing that user's
  permissions did not close the connection either.
- Removing a user closes its connection ("Authorization Violation") and it
  cannot log in again. A running stage whose user is revoked is closed for
  good, even if the user is granted again a few seconds later: the process must
  be restarted, and the restarted stage picks up the jobs queued meanwhile.
- `unschedule`, `getTask`, `getAllTasks` and `pruneAll` all work in attach mode
  under the stage's own permissions, on its own stream only. A task id naming
  another stage is refused by the service before it reaches the broker.
- `discard: new` cannot be combined with `allow_msg_schedules`, so a stream
  cannot refuse writes at a size cap. `max_bytes` with `discard: old` bounds the
  disk but drops the oldest jobs when a stage runs away.
- Reload time with 200 users in one included file: about 120 ms; with 2000 users
  (925 KiB) about 350 ms. Unchanged users stay connected. One account per stage
  reloads in a similar time.

## Gaps and constraints for whoever runs the broker

- Open question: the generated `RequiredSingletonServices` still requires
  `workflowService` and `workflowRunService` for an app that wires a queue
  worker, although the deploy build provides them, so the app casts.
- NATS permissions cannot filter reply subjects or a push consumer's
  `deliver_subject`. Observed: stage A can send a reply into B's inbox through
  its own API. The data is A's own and request tokens are random, so nothing of
  B's is exposed. Drop push-consumer support later if only pull is needed.
- `stagePermissions` does not validate project and stage. Whoever generates
  credentials (the broker operator) must apply the token rule itself: `[a-z0-9]+(-[a-z0-9]+)*`,
  at most 63. Without it, `a_b` + `c` and `a` + `b_c` name the same stream.
- Stream names are always derived (`pikku_<project>_<stage>`); there is no
  `NATS_STREAM` override, because attach mode never needs a name other than the
  one the broker operator creates from the same two tokens.
