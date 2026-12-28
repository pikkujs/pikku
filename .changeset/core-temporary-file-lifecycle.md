---
'@pikku/core': patch
---

Isolate an invocation’s scratch files in a private directory beneath the configured root. Use `getTempFileAbsolutePath` to obtain the per-instance path. Cleanup is safe after explicit deletes, repeated writes and failed streams. Keys must be relative paths without empty, `.` or `..` segments.
