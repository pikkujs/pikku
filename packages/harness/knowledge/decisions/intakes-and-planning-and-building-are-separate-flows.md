---
type: decision
title: Intakes, planning and building are separate flows, and each reference brings its own checks
description: The original rebuild flow attaches checks to each source and reconciles plans when a rebuild is requested.
tags: [harness, intake, reference, planning, build]
---

# Intakes, planning and building are separate flows, and each reference brings its own checks

> [!NOTE]
> This decision describes the original rebuild flow. For standalone research,
> [agents choose strategies and gates verify results](agents-choose-strategies-and-gates-verify-results.md).
> A capture or refresh may end with a validated artifact. Planning begins
> only when the owner requests a change. The existing reference API remains
> in use while that separation is introduced.

A project can be rebuilt from more than one source: a website, a CMS, Stripe, a codebase. The source kinds
differ, so what is checked, and how, is declared by the source's reference and not by the harness that runs it.

## A reference is self-contained

A reference's intake runs on its own, once per reference and again on a refresh. It is a full flow:

1. **Gather and extract.** Plain code reads the source into `artifacts/references/<id>/` (the website's capture runs
   by code, so no agent decides whether it ran or finished); an agent writes the notes a planner needs.
2. **Validate deterministically where it can.** Code checks the snapshot is whole and consistent (the website's
   capture check). It does not claim the content is faithful, because code cannot know.
3. **A review checks the extraction makes sense.** A model reads the snapshot and its notes.
4. **A mini plan** for consuming that source, written in the same plan format, checked by the reference's own plan
   rules over its own mini plan. One snapshot per mini plan, so its evidence cannot collide with another's.

Then it is ready to be consumed. Nothing outside the reference knows what its checks are.

## Where the code lives

The website reference lives in `@pikku/harness` at `intakes/website/`. The changes CLI is totally generic: it
knows plans of changes and nothing about any kind of source. Reference-specific code does not go in it, and the
host (the Studio) supplies only what runs the agent and the model, never what is checked.

## Planning reads every mini plan

The main harness loads every reference and its mini plan and a planner writes one plan:

- It reconciles with judgement. A website's `event_price` and the code's `event_cost` are one thing, and it picks a
  name without asking. It asks the owner only when it cannot tell, and about what the owner would care about.
- Every reconciliation it makes alone goes in a decisions record in the plan, so the owner can see afterwards what was
  decided for them.
- A coverage check is deterministic: every change of every mini plan appears in the plan, merged or kept, with its
  source; a silent drop is refused.
- The backstop checks run on the result: unique refs, dependencies resolve, no duplicate declaration left, no page
  claimed twice. A reviewer reads the plan against the mini plans.
- With one reference there is one mini plan, and this step is a handoff.

## Building is checked against each source a change covers

How a build is known to be right depends on the source. The reference type's `compare` slot is that check.

- Each change of the plan records what it covers: `covers: [{ reference, parts }]`.
- The build harness runs the `compare` of every reference a change covers, only for the parts it covers, beside the
  usual gates. The change is done when all of them pass. A source is only compared with itself.
- A website compares screenshots at the widths it was captured at; a CMS compares the records the app serves with the
  entities; Stripe compares the mapped products, prices and endpoints. A part with no deterministic compare is judged
  by the delivery reviewer against the change's "Done when", and is reported as unverified, never as replicated.
- At the end a report says, per reference, which parts are covered by finished changes and which passed.

## Running it

Each intake is a child workflow of the project's planning workflow and they run in parallel; the planning harness runs
when every child has settled. A refresh of one reference reruns that child and the planning after it. The Studio's
chat is one Pi session, so a single chat cannot serve several extraction agents at once: the captures run in parallel
(they are code) and the extraction turns follow one after another.

## What exists, and what does not

Built: the website reference with its gather and capture check, the plan gates and a model review of a plan, the intake
harness composing the attached references' gates, the Studio's run of one reference through gather, check, agent, gates
and filing as a single durable run, and the `compare` slot on the reference type with the Studio's page compare.

Not built: reviewers declared on the reference as gate agents that read a file, `covers` on a change, the planner that
reconciles several mini plans and its decisions record, the coverage check, the report, and the split of the Studio's
single run into child intake workflows and a planning run. With one reference the single run is both stages.
