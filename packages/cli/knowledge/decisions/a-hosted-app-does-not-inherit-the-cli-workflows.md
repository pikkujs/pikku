---
type: decision
title: A hosted app does not inherit the CLI's workflows
description: pikku dev, serve and scenario load the app into the CLI's own process, so the first app bootstrap evicts the CLI's allWorkflow and ciWorkflow from the shared workflow state
tags: cli, workflow, dev
---

# A hosted app does not inherit the CLI's workflows

The CLI is a Pikku app, and its generated `pikku-workflow-wirings-meta.gen.js`
writes `allWorkflow` and `ciWorkflow` into the root package's workflow meta. The
commands that host an app (`pikku dev`, `serve`, `scenario`) load the app's
bootstrap into that same process and state. An app with no workflows of its own
writes nothing there, so it inherited those two: core warned "2 workflow(s)
registered but no per-workflow orchestrator queues were found", and the app's
queues could have orchestrated them.

`loadUserBootstrap` and `loadScenarioBootstrap` call `evictCliWorkflows()` first,
which empties workflow meta and registrations. `allWorkflow` and `ciWorkflow`
run only in `pikku all` and `pikku ci`, which do not load an app bootstrap, and
`dev` runs codegen in a child process, so nothing in a hosting process needs them.

**What this rules out:**

- Resetting all root state before the app loads. The running command holds
  functions and services in it; only workflows were found leaking.
- Running the eviction on every load. It happens once per process, because a
  second call would drop the app's own workflows.
- Filtering the warning to hide the CLI's workflows. The orchestrator could still
  pick them up.
