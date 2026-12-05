---
'@pikku/addon-admin': patch
'@pikku/addon-altcha': patch
'@pikku/addon-graph': patch
---

The published package now ships `.pikku/addon/pikku-custom-types.gen.d.ts`, which its RPC map declarations import. Without it, a project with `skipLibCheck` saw every RPC's input and output as `any`. The build now runs `pikku dist` after `tsc` instead of copying files by hand, so the rest of the generated meta ships too.
