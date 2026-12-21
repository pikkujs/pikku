---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

`pikku addons remove <name>` takes an add-on out of an app. It removes the dependency with the project's own package manager, deletes the file that wires it, and runs `pikku all`. A package the app wires a second time stays installed. It never drops tables or deletes saved keys, and says so. It refuses an add-on that is not wired, one that another wired add-on uses, one whose package other files import, and a wiring file that holds other code, without changing anything; if the package manager fails, the add-on stays wired. On Windows, `pikku addons add` and `pikku addons remove` now run the package manager's `.cmd` shim through the shell.

Secrets and variables can now say `hostProvided: true`, which reaches `pikku-secrets-meta.gen.json` and `pikku-variables-meta.gen.json` so a console can stop asking for what a managed host supplies. The generated auth declarations mark the OAuth-proxy secret, its three settings, and the provider secrets an app does not configure itself.
