---
type: decision
title: Signed uploads are verified by the same check as signed reads
description: The local content handler refuses an upload whose presigned URL does not verify, using the same exported verifier that signed reads use
tags: core, content, security
---

# Signed uploads are verified by the same check as signed reads

`LocalContent.verifySignedURL` is the one function that decides whether a signed
read or a signed upload is genuine. Every runtime that serves local content
calls it.

The core handler's `handleUpload` verifies before writing anything and returns
the failure response when the check does not pass. Without the check, an
unauthenticated PUT could write to any key under the content root.

**What this rules out:** writing an upload key before its signed URL has verified,
and a separate upload check that could drift from the read check.
