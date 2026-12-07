---
'@pikku/cli': patch
---

An addon's `pikku.config.json` can no longer turn a `scaffold` feature on: a scaffold generates wiring, which belongs to the app that installs the addon. Folder settings such as `scaffold.pikkuDir`, and `false`, are still accepted.
