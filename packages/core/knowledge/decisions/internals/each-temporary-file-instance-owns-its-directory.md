---
type: decision
title: Each temporary file instance owns its directory
description: Cleanup removes an invocation's staged files and processor output while leaving the host and sibling invocations alone
tags: core, services, temporary-files
---

# Each temporary file instance owns its directory

Two handlers may both use `report.pdf`. A shared path lets the second writer
replace the first handler's output. A list of successfully written keys also
misses a partial write and any output created by a processor that takes a path.

A `TemporaryFileInstance` creates one directory on demand under the configured
root. File keys are trusted relative paths with no empty, `.` or `..` segments.
Pass a processor the path from `getTempFileAbsolutePath`. The host owns the
root and controls which processes may create files and links under it.

Each write streams into a sibling staging directory and renames the completed
file into place. A failed replacement leaves the previous version readable.
The caller finishes all reads and external processing before `cleanup` in
`finally`. Cleanup ends the instance, cancels and drains its writers and removes
only the directory it owns. Repeating cleanup is safe, including after a
removal error.
