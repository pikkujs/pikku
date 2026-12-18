---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

Add `addonVariableGrants` to `pikku.config.json`: variables every addon instance may read, on top of what each addon declares and what its `wireAddon` lends with `variableGrants`. The CLI registers the list on the app's state from the generated setup file, and the addon runner unions it into each addon's scoped `variables`, so a deploy platform's own variables, read by a global middleware that also runs inside addon functions, no longer throw `Access denied to variable` unless every `wireAddon` lists them. Variables only; secrets and credentials are still lent per instance.
