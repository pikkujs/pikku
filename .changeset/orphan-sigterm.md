---
'@pikku/deploy-standalone': patch
---

An orphaned sidecar now sends itself SIGTERM instead of calling `process.exit(0)`, so the server's signal handler runs the lifecycle `beforeStop` hooks and stops singleton services. Anything the server spawned no longer outlives a desktop shell that crashed. If the shutdown hangs, the process is forced out after 10 seconds.
