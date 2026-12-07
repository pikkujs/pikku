---
type: decision
title: Attention calls and variables come from scaffold.attention, not an addon
description: getAttention, refreshAttention and the refresh variables are generated into the project, because attention funcs can come from the app or any addon
tags: [cli, attention, scaffold]
---

# Attention calls and variables come from scaffold.attention, not an addon

Decided 2026-12-07. `getAttention` and `refreshAttention` shipped in the admin
addon, so a project needed that addon to read or refresh attention that its own
funcs, or another addon's, had declared.

```decision
chosen: Generate both calls and the refresh variables into the project with scaffold.attention.
rules-out:
  - Shipping them in the admin addon
because: Any addon can declare attention funcs, so the calls cannot belong to one.
```
