---
'@pikku/guard': patch
---

Make scrubbing bounded and idempotent, detect more invisible Unicode and inline HTML hiding without dropping visible `aria-hidden` content, and report removals from middleware. Cache completed reviews, review chunks concurrently with per-chunk timeouts, and skip review of typed user text by default. Pass through non-JSON tool results.
