---
'@pikku/harness': patch
'@pikku/cli': patch
---

`@pikku/harness` now runs harnesses as well as declaring them.
`@pikku/harness/engine` holds `runHarness` and the helpers gates use, and
`@pikku/harness/pi` the Pi builder and gate agent. Declaring stays free of
dependencies; running needs `@pikku/core` and `zod`. The tool runner, findings
and redaction behind `@pikku/cli/addon-support/changes` now come from
`@pikku/harness/engine`.
