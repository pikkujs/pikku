---
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Functions with `audit: true` now always run `createWireServices`. A function that read only singleton services was marked `singletonServicesOnly`, so a factory that wraps `kysely` for auditing was skipped and its database writes were not recorded. Run `pikku all` again to update the generated metadata.
