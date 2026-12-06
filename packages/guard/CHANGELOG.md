# @pikku/guard

## 0.0.1

### Patch Changes

- 32bc486: Make scrubbing bounded and idempotent, detect more invisible Unicode and inline HTML hiding without dropping visible `aria-hidden` content, and report removals from middleware. Cache completed reviews, review chunks concurrently with per-chunk timeouts, and skip review of typed user text by default. Pass through non-JSON tool results.
- 32bc486: Accept multi-megabyte pages in standalone scrubbing. Cap the cleaned string rather than discarding ordinary large pages or truncating markup before it has been fully scrubbed. The middleware keeps its stricter input default.
- 32bc486: Add opt-in deterministic scrubbing, tool-free review, and agent middleware for untrusted text, HTML, and JSON. These filters reduce exposure to prompt injection; they do not replace permissions or approvals.
- Updated dependencies [59a6219]
- Updated dependencies [4443455]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
