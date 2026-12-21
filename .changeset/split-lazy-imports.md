---
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
---

Set `deploy.splitting: true` in `pikku.config.json` to keep each lazily imported module in its own file, so a standalone server only holds in memory the code it has used. It is off by default. When it is on, ship every `bundle.chunk-*.js` beside `bundle.js`; the compiled binary embeds them for you. Providers other than standalone keep building one file.
