---
'@pikku/cli': patch
'@pikku/skills': patch
---

`pikku addons add` refuses an add-on when it, or a `@pikku/*` package it brings in, needs a newer Pikku package than the project has. It used to report success and leave an app that failed at its next start with a missing export. The add-on is taken out again, and the message names both versions and what to do first. An add-on made for an older Pikku gets a warning. An add-on that `package.json` already lists is now only wired: its version stays, and backing out no longer removes it.

`pikku addons add <package> --name <name>` wires a published add-on under a name you choose, also a second time next to the first. Adding one that is already wired without `--name` now fails and says so, where it used to do nothing and exit 0.
