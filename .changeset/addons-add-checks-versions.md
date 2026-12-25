---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku addons add` refuses an add-on when it, or a `@pikku/*` package it brings in, needs a newer Pikku package than the project has. It used to report success and leave an app that failed at its next start with a missing export. The add-on is taken out again, and the message names both versions and what to do first. An add-on made for an older Pikku gets a warning. Undoing an add now puts `package.json` and the lockfile back as they were, so a dependency the project already had is kept.
