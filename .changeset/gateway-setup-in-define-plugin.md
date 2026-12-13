---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

`definePlugin` takes `gateways`, keyed by a `wireGateway`'s `platform`, so a package declares how Studio sets up a chat-app gateway (`keys`, `address`, `check` and `link` steps, whose `title` and `text` are message keys) without any runtime code. A main app now gets the typed `definePlugin` at `#pikku/screens`, as an addon gets `#pikku/addon/screens`. New checks: a `wireGateway` whose platform has no `gateways` entry is a warning, and a failure under `--strict-meta` (PKU372); a second `definePlugin` in one package, which used to replace the first, is a build error naming both files (PKU371). A `keys` step's `secret` in the app's own `definePlugin` must be a declared secret (PKU373, typed in `#pikku/screens`), and `setup: []` is refused (PKU345).
