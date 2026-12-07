---
'@pikku/inspector-go': patch
---

Both inspectors report PKU124 for a spread or computed key in a harness, its agent, `talk` or an MCP server, or in a
gate or gate agent, instead of leaving what it holds (a `writes` among them) out of the meta.
