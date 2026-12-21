---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

Deliver scoped incident workflow assignments independently of provider jobs. Regenerate the incident scaffold, configure a workflow grant on the host and use handoff to start one workflow run per assignment. Internal response jobs can now run from the scheduler without a signed-in user.
