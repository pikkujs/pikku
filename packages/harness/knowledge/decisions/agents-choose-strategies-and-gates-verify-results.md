---
type: decision
title: Agents choose strategies and gates verify results
description: Skills share expertise, tools expose capabilities and infrastructure enforces the conditions for accepting work.
tags: [harness, agents, skills, gates, verification]
---

# Agents choose strategies and gates verify results

**Put intelligence in agents, expertise in skills, capabilities in tools and
guarantees in infrastructure.**

A better model should be able to find a better way to do the work without a
framework change. A future agent should also be able to start with an empty
conversation and encounter the same checks as the agent that made the change.

| Layer | Responsibility | Example |
| --- | --- | --- |
| Agents | Exercise judgement about scope, sequence and delegation. | Decide which parts of an unfamiliar application need deeper investigation. |
| Skills | Teach reusable techniques and trade-offs. | Suggest starting a large migration with a table of contents and a dependency map. |
| Tools | Offer operations with explicit inputs and outputs. | Capture a page, inspect a repository or request a child workflow. |
| Infrastructure | Enforce authority and decide which results can be accepted. | Restrict access, run required verifiers and preserve their findings. |

## Keep decisions effective after the conversation ends

A knowledge note records the reason for a decision. A compiler check or
regression test can catch a violation weeks later, even when the author,
agent or model has changed. When a decision has a testable consequence,
encode that consequence in a type, schema, test or other verifier and run
it through the existing harness gates on subsequent changes.

For example, if only the owner may approve a quote, keep the business reason
in knowledge. Exercise the approval operation both as an owner and as a crew
lead. Verify that a refused attempt leaves the quote unchanged. Checking
whether the approval button is hidden would cover only the interface.

## State precisely what passed

The harness already runs the configured gates and returns blocking findings
for another attempt. Reuse that mechanism. The strength of a completion
claim depends on the checks that actually ran against that revision.

- A compiler checks the constraints expressed by the types. Tests cover the
  behaviours and cases they exercise.
- For a 3D model, a verifier could check manifold geometry, fit within the
  build volume and successful toolpath generation with a pinned slicer and
  printer profile. Report that the model passed those checks. Confirming
  a successful physical print requires evidence from a print.
- A model reviewer can judge how well a design fits a brand. Record the
  judgement separately from reproducible checks, even when both gate delivery.

A failed, skipped or unavailable check cannot support a claim that it passed.
Retain the input revision, relevant settings and result with the evidence.

## Keep strategy flexible and authority explicit

A workflow can host a [child harness](a-harness-workflow-can-run-as-a-child-workflow.md).
The agent may choose to delegate as the investigation develops. A fixed
delegation tree or a mandatory planning pass would turn one useful strategy
into a constraint on every future model.

The host must restrict each delegated task to the resources and operations
granted by its parent. The existing [writes check](a-harness-declares-its-agent.md)
detects changes outside a declared scope after execution. Preventing access
in the first place requires isolation and permissions enforced during execution.

For research, a validated artifact can be the entire deliverable. A request to
investigate a source carries no implicit request to plan or implement changes.

## One run judges one result

An exploration may span several runs. Reuse an authorized agent session and
environment across revisions, but keep the input versions, output version and
checks of each result distinct. A successful empty gate list means only that
the agent finished. It does not show that an owner accepted the result.

The host alone selects isolated execution. It supplies the sandbox and
read-only verifier inputs and owns publication. Git enforcement stays on for
ordinary builds. An isolated run refuses declarations whose guarantees depend
on checking a commit. Media type declarations guide discovery and never confer
authority to use an asset.
