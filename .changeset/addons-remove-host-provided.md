---
'@pikku/cli': minor
'@pikku/core': patch
'@pikku/inspector-go': patch
---

`pikku addons remove <name>` takes an add-on out of an app. It deletes the file that wires the package, removes the dependency with the project's own package manager, and runs `pikku all`. It never drops tables or deletes saved keys, and says so. It refuses an add-on that is not wired, and one that another wired add-on uses, without changing anything; if the package manager fails, the wiring file is put back. On Windows, `pikku addons add` and `pikku addons remove` now run the package manager's `.cmd` shim through the shell.

Secrets and variables can now say `hostProvided: true`, which reaches `pikku-secrets-meta.gen.json` and `pikku-variables-meta.gen.json` so a console can stop asking for what a managed host supplies. The generated auth declarations mark the OAuth-proxy secret, its three settings, and the provider secrets an app does not configure itself.
