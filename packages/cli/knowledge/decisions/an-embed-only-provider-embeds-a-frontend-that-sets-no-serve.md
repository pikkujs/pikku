---
type: decision
title: A provider that can only embed frontends embeds one that sets no serve
description: Deploying to standalone (embedded frontends, no deployFrontend) treats the project's one deployable frontend as if it set serve, instead of failing the plan
tags: cli, deploy, frontend, standalone
---

# A provider that can only embed frontends embeds one that sets no serve

`embedWhereProviderOnlyEmbeds` (`packages/cli/src/functions/commands/deploy-backends.ts`), called by `deploy plan` and
`deploy apply` before `assertFrontendSupported`.

The starter's frontend is `kind: "ssr"`, `deploy: true` and sets no `serve`: on Cloudflare it deploys on its own. A
standalone build hosts frontends only inside the binary (`frontends.embedded`, no `deployFrontend`), so
`pikku ci -p standalone`, which Studio runs for every project, stopped at `plan` and a project made from the starter
could never pass CI (DEV-247).

A frontend that would deploy on its own through a provider that can only embed it is embedded instead, as if it set
`serve: {}` (`urlPrefix: "/"`, the index fallback off for `ssr`). The resolved config is updated, because the backend
build embeds whatever `servedFrontend` names. It says so in the log.

## Limits

- Only when no frontend sets `serve` already: a pikku server serves one frontend, and the project's own choice wins.
  A second unserved frontend keeps the error.
- Only a kind the provider hosts: an unsupported kind keeps the kind error.
- A provider with `deployFrontend` is never changed: the frontend deploys on its own, as configured.
