---
'@pikku/cli': patch
'@pikku/inspector-rs': patch
---

The CLI now installs both inspectors and uses Go if the default Rust binary is unavailable. Explicit engine choices stay strict. A release can omit macOS ARM64 Rust after a confirmed runner shortage and human approval.
