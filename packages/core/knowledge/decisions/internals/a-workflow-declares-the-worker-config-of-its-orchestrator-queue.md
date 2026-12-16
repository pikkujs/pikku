---
type: decision
title: A workflow declares the worker config of its orchestrator queue
tags: workflow, queue
---

# A workflow declares the worker config of its orchestrator queue

`wireWorkflowQueueWorkers` registered every `wf-orchestrator-<workflow>` queue
with no config, so an app could not cap one workflow: NATS maps
`PikkuWorkerConfig.batchSize` to `max_ack_pending` (default 10), and the
service's `queueConcurrency` only applies to the `shared-groups` strategy.

`pikkuWorkflowFunc({ queue: { batchSize: 2 } })` (type `WorkflowQueueConfig`, a
`Pick` of the numeric `PikkuWorkerConfig` fields) is read by the inspector from
the source, so the numbers must be literals. It rides on the graph meta
(`queue`) and on the generated `wf-orchestrator-<workflow>` queue meta
(`config`), which is where `QueueWorkersMeta` already had a `config` slot.
`registerDedicatedQueues` hands `entry.config` to `wireQueueWorker`.

Only the orchestrator queue takes it. `wf-step-<rpc>` queues belong to a
function, not a workflow, and the shared queues keep the service's
`concurrency`. A workflow that declares nothing keeps the adapter default.
