---
'@pikku/cli': patch
---

`pikku ui pages compare --after-start <commands>` runs shell commands, one per line, once the compare's own backend (started for a parallel changeset's linked worktree) answers, each with `PIKKU_API_URL` and a studio session in `PIKKU_STUDIO_TOKEN`, so a caller can fill the app before its pages are photographed. A failing command is named in the compare's note and, with `afterStart: { ran, failures }`, in report.json. The CLI does not know what the commands do.
