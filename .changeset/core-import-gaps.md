---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/skills': patch
---

`pikku validate`'s core-import check now hints a leaf that exports the names it reports: `#pikku/agent` re-exports `runAgent` and `resolveModelAlias`, `#pikku/mcp` re-exports `getMCPToolsMeta`, `runMCPTool` and `MCPError`, `#pikku/scenarios` re-exports `runConversation`, `TargetAgentDriver` and `VirtualUserLLM`, and `#pikku/utils` re-exports `getSchema`. The check also reads `lint.coreImport` from the root `pikku.config.json` when it runs in a main package, whose own config may only hold `"main": true`.
