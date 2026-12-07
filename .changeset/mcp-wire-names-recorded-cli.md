---
'@pikku/cli': patch
---

The generated MCP metadata records each tool, resource and prompt's `wireName`, and the generated meta module sets an index from wire name back to registered name, so the runtime no longer works the names out on every call. Re-run `pikku` after upgrading. Until then the runtime derives the names itself, as it did before.
