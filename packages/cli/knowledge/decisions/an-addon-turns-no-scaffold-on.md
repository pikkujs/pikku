---
type: decision
title: An addon turns no scaffold feature on
description: A config with "addon" is refused when a scaffold feature is enabled, because a scaffold generates wiring and an addon may not wire
tags: [cli, addon, scaffold, config]
---

# An addon turns no scaffold feature on

Decided 2026-12-07. Switching `scaffold.attention` on in an addon generated a
`wireScheduler` there, which failed late as PKU920 and named a file nobody
wrote.

```decision
chosen: Refuse the config when it loads, naming each enabled scaffold feature.
rules-out:
  - A check inside each scaffold generator
  - Skipping the scaffold silently in an addon
because: No scaffold has a place in an addon, so one rule at the config covers
  them all and says what to do.
```
