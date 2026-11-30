---
'@pikku/addon-admin': patch
'@pikku/addon-altcha': patch
'@pikku/addon-graph': patch
---

The published package now ships `.pikku/addon/pikku-custom-types.gen.d.ts`, which its RPC map declarations import. Without it, a project with `skipLibCheck` saw every RPC's input and output as `any`. `@pikku/addon-graph` also ships its agent and workflow map declarations, which its build was copying from the wrong directory.
