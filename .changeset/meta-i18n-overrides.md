---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

Translated meta. The text in code stays the base language; `i18n/<locale>.json` (kind → id → property, `{name}` placeholders) overrides it per key. `pikku all` checks each catalog against the generated meta (PKU379 override of nothing, PKU380 placeholder mismatch, PKU382 invalid catalog, PKU381 stale translation, PKU383 add-on not publishing `i18n/`) and writes it to `.pikku/i18n/<locale>.json`. The meta service's text getters take an optional `{ locale }` and overlay it, falling back `de-AT` → `de` → code; with no locale they return exactly what they did before. An app overrides an add-on's text under `addon.<namespace>`. The helpers live under the unpinned `@pikku/core/internal/i18n`; the public change is the optional `{ locale }` on the meta service getters.
