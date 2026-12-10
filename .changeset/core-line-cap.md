---
'@pikku/core': patch
---

Fold the sub-workflow guard in `rpcStep` into the step-lease check, bringing `pikku-workflow-service.ts` back under the 2000-line module cap. No behaviour change.
