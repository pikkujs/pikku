---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/inspector': patch
'@pikku/test': patch
'@pikku/cloudflare': patch
---

Resume the step whose pinned RPC was missing without replaying exhausted siblings or forwarding a refused version to another deployment. Restore Cloudflare workflow resumption, preserve cancellation run IDs and wrapped wire reads, and identify addon scenario steps passed to `scenario.do`.
