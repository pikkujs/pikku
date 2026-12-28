---
'@pikku/core': patch
---

Advance the next due time when a virtual user schedule from a store has an interval that rounds to zero. Concurrent ticks reading the same due row can now dispatch only one run. The interval calculator and the generated schedule form keep their existing behavior.
