---
'@pikku/cli': patch
---

`pikku all` no longer waits five minutes on its own main-package pass. Since the root and the main package write one `.pikku`, the pass asked for the lock its parent held; a pass now runs inside the lock its parent holds.
