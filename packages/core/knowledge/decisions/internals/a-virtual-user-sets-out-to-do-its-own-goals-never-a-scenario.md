---
type: decision
title: A virtual user sets out to do its own goals, never a scenario
description: A run's goals are the virtual user's declared goals plus any added for that run; scenarios are not read, because a scripted multi-person test makes no sense as one person's goal
tags: core, virtual-users, scenarios
---

# A virtual user sets out to do its own goals, never a scenario

A virtual-user run is given one list of goals: the virtual user's declared
`goals`, then any added for that run (`--goals`, or `goals` on
`admin:runVirtualUser`). The CLI and the scaffolded run build the same list, in
`virtual-user-scaffold.ts` and `commands/virtual-user.ts`. The model is told
each goal in those words and works out the API for itself.

Scenarios are not read. A scenario uses virtual users as its cast — a step
`{ virtualUser: dana }` signs in as Dana — and that link only goes one way.

## Rejected: goals read off the scenarios

Until 2026-12 `deriveIntents` turned every scenario into a goal and
`intentsForVirtualUser` handed it to each virtual user the scenario named,
on the grounds that the scenarios were already written. The scaffolded run
also passed only run-time goals, so from Studio a virtual user's declared
goals were never used at all.

It did not survive contact with a real project. A scenario is a script for
several people with pass/fail checks, so as one person's goal it reads wrong:

- a technician was handed the dispatcher's steps, was refused, and gave up;
- a security scenario ("another company cannot see the board") read as a
  problem to fix, so a user went looking for permission settings;
- a step that waits on someone else ("the job reads as done") can never be
  finished by the person handed it.

Narrowing each person to their own steps made it less wrong, not right. The
idea of a virtual user sometimes running a scenario to check it still works was
dropped with it: that is what `pikku scenario run` is for.
