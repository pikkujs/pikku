---
type: overview
title: Decisions
description: Choices made about the harness declarations package
---

# Decisions

<!-- pikku:knowledge-index -->
- [A harness declares its agent](a-harness-declares-its-agent.md) — The declaration says who the agent is and what it may change, and one declaration serves chat and builds
- [A harness run is a compiled workflow of one wire call, hosted by a run extension](a-harness-run-is-a-compiled-workflow-hosted-by-a-run-extension.md) — pikkuHarnessWorkflowFunc compiles to a graph that calls runHarness on the run's wire; harnessRunExtension provides it, only to a workflow whose graph names it, and records each closure as an inline step
- [A harness workflow can run as a child workflow](a-harness-workflow-can-run-as-a-child-workflow.md) — runHarness accepts a wire the run extension built for a harness workflow as well as a run started with the harness wire type, so a DSL workflow can use a harness workflow as a step
- [Agents choose strategies and gates verify results](agents-choose-strategies-and-gates-verify-results.md) — Skills share expertise, tools expose capabilities and infrastructure enforces the conditions for accepting work.
- [Harness declarations live outside core](harness-declarations-live-outside-core.md) — Core never carries code or types that only exist for development-time checking
- [Intakes, planning and building are separate flows, and each reference brings its own checks](intakes-and-planning-and-building-are-separate-flows.md) — The original rebuild flow attaches checks to each source and reconciles plans when a rebuild is requested.
- [The engine lives with the declarations](the-engine-lives-with-the-declarations.md) — One package declares harnesses and runs them, with the runtime behind its own entry points
<!-- /pikku:knowledge-index -->
