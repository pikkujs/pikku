---
'@pikku/cli': patch
---

`pikku ui pages compare` in a changeset worktree runs each reference's `artifacts/references/<name>/import.ts` (as `bun import.ts <api url>`, in name order) once its own backend answers, so pages that show imported content are photographed with it; a failing import is named in the compare's note.
