---
type: decision
title: Default judge prompts follow the reference policy
description: A scenario can provide a reference to a scorer that also grades live runs
tags: core, agent, scorer
---

# Default judge prompts follow the reference policy

A scenario can grade the same answer with a correctness judge and a clarity
judge. Only the correctness judge needs the answer key. Giving both models
the key makes the clarity judge assess a different task in a scenario than
it sees on live traffic.

`requiresReference` controls the default prompt. A judge with this setting
requires an answer key and receives it in a reference section. Other judges
omit the section even if the scenario supplies the key. An application that
sets `prompt` owns the message and receives the original input. Changing the
shared input would also change those custom prompts.

This decision is independent of `toolCalls`. The `full` preview keeps at most
500 UTF-16 code units of each argument or result before the truncation
marker. If a pair straddles the limit, the entire code point is omitted.

The [generated project assertion](../../../../../verifiers/middleware-and-permissions/src/functions/judge.assert.ts)
checks the message delivered by `gradeRun` to the model provider.
