---
type: decision
title: A virtual user interruption requires a change of goal
description: A return reminder belongs to a goal the user actually left and came back to
tags: core, virtual-user
---

# A virtual user interruption requires a change of goal

A requested move describes what the scheduler tried. A suspension count records
what the user experienced. If the user keeps working on the only open goal,
the transcript and the run record should both show uninterrupted work.

A new goal starts with a fresh conversation, even if the previous goal was
suspended. Only a return to a goal with previous work merits the warning that
things may have changed. This also applies after completing or giving up on a
different goal.

A fixed seed still replays a run within the same scheduler version. Correcting
the candidate list can change the schedule produced by an older version.
