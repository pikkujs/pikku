---
'@pikku/inspector-rs': patch
---

The Rust inspector now extracts pikkuWorkflowFunc bodies exactly as the Go one does: the closed whitelist (PKU641), expression trees, set, fail, waitFor and try steps, approval schemas and parallel loop arms, with the same graph.
