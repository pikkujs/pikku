---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/mongodb': patch
'@pikku/redis': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/skills': patch
---

A workflow run that ends early now undoes what it completed, however it ends. A `WorkflowCancelledException` thrown by a DSL body goes through the same cancel as `cancelRun`, keeping its reason, and an error outside the body, a changed workflow definition or a throwing scenario `after` hook compensates too. Source rebuilt from a cancel step passes the run id and an escaped reason.

A child run that its parent step never linked is now found and waited for, or the step fails as lost. An approval decision is refused once its run takes no more steps, a step deadline no longer waits without limit to read its run, and `cancelRun` reports the status the run reached when it could not drive it on.

`markFailedUnlessUnwound` and two `WorkflowRunEngine` methods are removed: see `docs/MIGRATION.md`.
