---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

`wireMCPResource` and `wireMCPPrompt` no longer fail the build with PKU463 for a function that is not exported. Its output defaulted to `MCPResourceResponse` or `MCPPromptResponse` without a schema being generated for it.
