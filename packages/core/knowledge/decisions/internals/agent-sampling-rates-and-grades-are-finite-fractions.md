---
type: decision
title: Agent sampling rates and grades are finite fractions
description: Validate sampling at declaration and grades before returning or persisting them
tags: core, agent, scorer
---

# Agent sampling rates and grades are finite fractions

Sampling and scoring use the closed interval from zero to one. Check
`Number.isFinite` explicitly. A range check alone accepts `NaN`, which makes the
sampling comparison false for every run. JSON also serializes `NaN` as `null`.

`gradeRun` is the common path for a scenario assertion and the live lane worker.
Validate there before a score can reach either caller or `saveScore`. Reject
invalid heuristic grades so the author can fix the calculation. A model judge
already clamps numeric answers into range before it returns the grade.
