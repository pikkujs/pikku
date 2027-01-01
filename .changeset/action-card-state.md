---
'@pikku/core': patch
'@pikku/cli': patch
'create-pikku': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A `definePlugin` action can say `state` instead of `run`: the host leaves the card in it and calls nothing. A new lint rule, `lint.enforceCardState`, reports a function whose only job is to return a card's `$state`.
