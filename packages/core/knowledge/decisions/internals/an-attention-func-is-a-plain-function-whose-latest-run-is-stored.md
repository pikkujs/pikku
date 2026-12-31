---
type: decision
title: An attention func is a plain function whose latest run is stored
description: A widget says whether it needs a look through pikkuAttentionFunc; one timer runs the checks that are due as plain function calls and the host reads the stored result
tags: core, attention, addon
---

# An attention func is a plain function whose latest run is stored

`pikkuAttentionFunc({ widget, every, func })` declares whether one widget of an addon's arranged screens needs a look. It exists for the host's "Needs attention" view, which lists the widgets that do across every screen a person may see.

**Why a separate func and not the screen's own source.** A host that opened every screen's full source to find the few that need a look would run as many page loads as there are screens. The func reads the cheap facts and returns a number the host can rank: `score` 0..1, comparable across addons, plus `reason`, `impact` and `since` for the sorts a card cannot express.

**Why not a workflow.** It was first a persisted workflow (`attention.<widget>`) so each step showed in the run list, but a schedule of `1m` over every project and widget created thousands of runs an hour, and in Pikku Studio a 3 GB SQLite file, for history nobody read. The stored `failed` result is what a person sees. A check is not retried; the next due tick is the retry.

**Why stored results.** Nothing is checked when a person looks. Every run is stored per project and widget with `updatedAt`, and `getAttention` reads the latest. A check that fails stores `failed` with the error, so the host shows "couldn't check" instead of hiding the widget. The store is the `attentionResults` service, with an in-process default.

**Why the timer is handed its widgets.** The scaffold gives core one `rpc.invoke` per widget, written inside the function bodies, so the deploy planner places and binds each func as it does any other and one server behaves as many do. Without a map core calls the registered funcs in-process, which serves hosts that call it directly. An abort signal does not cross `rpc.invoke`: a timeout stops the waiting, not a func running elsewhere.

**Why one timer.** `refreshDueAttention` is the body of a single scheduled task that the app's `scaffold.attention` generates, every minute. `every` is a staleness rule, not a cron of its own, so a project with many widgets has one task, the app's source shows it, and core schedules nothing by itself. A result counts as due 30s early, because it is stamped when the check finishes and a `1m` func would otherwise run every other minute.

**Why no `overlap: false` on that task.** One slow widget would hold up every other. Instead a (project, widget) in flight is skipped, checks share one concurrency limit per process, and a check that overruns gives its slot back while staying in flight until it settles. Between instances a `leaseService` does the same, and the stored run is read again under the lease.

**Why it refreshes only projects that asked.** A func takes a `projectKey`, and the process does not know which projects exist. `refreshAttention` records the project against the widget.

**Rejected.** A persisted workflow per check (run history nobody reads, unbounded growth). A scheduled task per widget, registered by core at runtime. Cron expressions in `every`: a duration is what the author means, and seconds are refused because a cron cannot express them. Reading `widget` by running the module: `pikku all` reads it from source, so it can name the widget and the plugin before anything runs. Storing nothing and recomputing at read time: that is the cost the func exists to avoid.

**Gotcha.** `widget` and `every` are read statically and must be string literals. The CLI reads `*.attention.ts` files itself instead of the inspector, so a declaration outside such a file is refused.

The timeout belongs to the check. Once it settles, cancel the timer before
writing the result. A slow store must not abort a successful check. The
project and widget still count as in flight until that write settles, so a
second tick cannot repeat the check while the first result is being saved.
