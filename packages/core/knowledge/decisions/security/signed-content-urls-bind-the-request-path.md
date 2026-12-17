---
type: decision
title: Signed content URLs bind the request path and verify fail-closed
description: A signature that only carries timestamps authorizes every asset, and a verifier with no key must refuse rather than allow
tags: content
---

# Signed content URLs bind the request path and verify fail-closed

`LocalContent` signs and verifies its own URLs with HMAC-SHA256, the way S3 or
Backblaze keep their signing inside the store. The signature covers the decoded
request path and the time window. `LocalContent` requires a strong key and
throws without one; a server with no `LocalContent` to ask rejects with 403
rather than allowing the request, logging once per process so an
attacker-triggerable path cannot flood.

A signature over `{signedAt, expiresAt, notBefore}` alone proves only _when_ a
URL was issued, never _what_ it was issued for. Any valid token was a skeleton
key: swap the pathname from a public thumbnail to a private document and the
signature still verifies. Timestamps bound the window; only the path binds the
asset.

The path is the representation both signing entry points can produce and the
verifier can reconstruct — it sees a request line, and cannot recover the
bucket/key split from it. `signedContentPath` normalizes both sides identically
(pathname only, origin and query dropped, `decodeURIComponent` falling back to
the raw pathname on a malformed escape) so a difference in encoding cannot
become a difference in verdict.

`pikku serve` and `pikku dev` pass a random per-process key, so local content
serving works with no configuration without shipping a fail-open path. A
standalone deployment passes a dedicated secret and keeps it across restarts, so
a release swap preserves links until their original expiry.

**What this rules out:** signing a URL without binding it to what it grants;
returning "valid" from a verifier that could not check anything; normalizing the
path differently on the two sides; a separate signing service beside
`LocalContent`; and constructing `LocalContent` without a key.
