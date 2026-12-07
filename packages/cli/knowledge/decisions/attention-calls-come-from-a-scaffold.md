---
type: decision
title: Attention runs from scaffold.attention in the app, not from an addon
description: The one timer, getAttention, refreshAttention and the variables are generated into the app, because attention funcs can come from the app or any addon
tags: [cli, attention, scaffold]
---

# Attention runs from scaffold.attention in the app, not from an addon

Decided 2026-12-07. `getAttention` and `refreshAttention` shipped in the admin
addon, so a project needed that addon to read or refresh attention that its own
funcs, or another addon's, had declared.

```decision
chosen: Generate the one timer, both calls and the variables into the app with scaffold.attention.
rules-out:
  - Shipping them in the admin addon
  - Core scheduling a task per widget whether or not the app asked
because: Any addon can declare attention funcs, so the calls cannot belong to one.
```
