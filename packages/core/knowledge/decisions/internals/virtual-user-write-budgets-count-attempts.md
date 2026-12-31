---
type: decision
title: Virtual user write budgets count attempts
description: A lost response leaves the outcome of an attempted write unknown
tags: core, virtual-user
---

# Virtual user write budgets count attempts

The app can commit a change before a connection closes. Waiting for the reply
to spend a write would let the next model turn send another request past a hard
limit. A simulated double click also sends two requests during one turn, so
the engine must reserve each write at dispatch.

The report still counts calls and mutations for which a response arrived.
Transport errors appear as findings. This preserves the meaning of existing
run reports even when the budget is spent before a response arrives.
