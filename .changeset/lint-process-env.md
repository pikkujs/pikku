---
'@pikku/cli': patch
'@pikku/lambda': patch
'@pikku/n8n-import': patch
---

`pikku all`, `db reset`, `db seed`, `update`, `dev` and `workflow` read `PIKKU_TIMING`, `NODE_ENV`, `npm_config_registry`, `PIKKU_DEPLOY_CODEGEN`, `PIKKU_ENV` and `PIKKU_FULL_SCENARIO_BARREL` through the `variables` service instead of `process.env`. Behaviour is unchanged. Three internal import cycles are broken (cli validate checks, the Lambda WebSocket handler, n8n-import credentials); nothing exported changes.
