---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/skills': patch
---

fix(workflow): `pikku.config.json` refuses the `workflows` block nothing read, and `workflow.sleep` takes a duration string only (the skill no longer says milliseconds)
