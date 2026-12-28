---
'@pikku/core': patch
---

Parse command options in the right group, respect defaults and literal arguments after `--`, and run parent middleware. Give parsed and raw channel renderers the logger-only `CorePikkuCLIClientRender` contract. Parsed renderers typed against server services should use `ClientCLIRenderServices`. Drain accepted output in order and release subscriptions after a renderer fails.
