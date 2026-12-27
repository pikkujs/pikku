# @pikku/guard

## 0.0.2

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- Updated dependencies [757c808]
- Updated dependencies [eeb87ec]
- Updated dependencies [c4b5307]
- Updated dependencies [d758611]
- Updated dependencies [13806d4]
- Updated dependencies [92388cb]
- Updated dependencies [c338992]
- Updated dependencies [f3e1500]
- Updated dependencies [05597fd]
- Updated dependencies [cb15d73]
  - @pikku/core@0.12.171

## 0.0.1

### Patch Changes

- 32bc486: Make scrubbing bounded and idempotent, detect more invisible Unicode and inline HTML hiding without dropping visible `aria-hidden` content, and report removals from middleware. Cache completed reviews, review chunks concurrently with per-chunk timeouts, and skip review of typed user text by default. Pass through non-JSON tool results.
- 32bc486: Accept multi-megabyte pages in standalone scrubbing. Cap the cleaned string rather than discarding ordinary large pages or truncating markup before it has been fully scrubbed. The middleware keeps its stricter input default.
- 32bc486: Add opt-in deterministic scrubbing, tool-free review, and agent middleware for untrusted text, HTML, and JSON. These filters reduce exposure to prompt injection; they do not replace permissions or approvals.
- Updated dependencies [b6537c1]
- Updated dependencies [1f7bcb9]
- Updated dependencies [aaa22ea]
- Updated dependencies [59a6219]
- Updated dependencies [e212b3e]
- Updated dependencies [5eb6060]
- Updated dependencies [4443455]
- Updated dependencies [659bddc]
- Updated dependencies [5612afc]
- Updated dependencies [d290fa8]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
