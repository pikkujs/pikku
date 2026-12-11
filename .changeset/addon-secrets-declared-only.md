---
'@pikku/cli': patch
'@pikku/inspector': patch
---

An addon's readable secrets are now exactly the ones it defines with `defineSecret`. Before, any secret read the inspector found by scanning the addon's source (`getSecret('X')`) was allowed too, so an undefined read authorized itself. Such a read is now denied at runtime, unless the app wired the addon with `globalSecrets`; define the secret in the addon, or lend it from the app with `secretGrants` on `wireAddon`.
