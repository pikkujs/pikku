---
type: decision
title: A GET is readonly and every other method a write
description: The generator sets readonly on functions for GET and HEAD operations only, so a search sent as a POST counts as a write
tags: [openapi, codegen, readonly]
---

# A GET is readonly and every other method a write

Decided 2026-12-28. Read-only sessions, agents and approval rules all go by a
function's `readonly`. Without it they treat a plain lookup as a change.

```decision
chosen: readonly on every function generated for a GET or HEAD, on no other
rules-out:
  - Guessing from a name or description that a POST only searches
because: The method is the only thing a spec promises about side effects. A
  wrong guess would let a write through without asking.
```

- An operation that searches with a `POST` asks for approval. Its maker can set
  `readonly` by hand.
