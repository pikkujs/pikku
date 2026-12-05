---
'@pikku/harness': patch
'@pikku/inspector-go': patch
---

A harness can declare its agent (prompt, skills, tools, extensions, MCP servers, variables and a `talk`
override) and the paths it may change. `@pikku/harness/pi` gains `piProfile`, an open conversation
(`piSession`), and `piAgent` can fork a conversation and be steered while it builds.
