---
'@pikku/cli': patch
'@pikku/inspector': patch
'@pikku/skills': patch
'@pikku/addon-altcha': patch
---

An addon is a connection unless its `pikku.config.json` has `"addon": { "extension": true }`. An addon that ships tables, agents, workflows, harnesses or Studio screens without it fails `pikku all` with PKU923, which names what it found. The published addon meta carries the flag as `package.extension`, and `pikku new addon --ui` writes it.
