---
'@pikku/harness': patch
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

The experimental harness declarations moved from `@pikku/core/harness` to a new
package, `@pikku/harness` (AGPL-3.0-only). Change the import to
`@pikku/harness` and install it as a dev dependency. `@pikku/core` no longer
exports `./harness`, and its function meta type no longer declares `harness`,
`failOn` or `writes`: read them through `HarnessFunctionMeta`.
