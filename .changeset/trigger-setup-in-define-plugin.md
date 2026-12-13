---
'@pikku/core': patch
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

feat: declare trigger wording and webhook source setup in definePlugin

`definePlugin` takes `triggers` (keyed by a `wireTrigger`'s name: a `title` and a `description`, message keys) and `triggerSources` (keyed by a webhook source's name: the gateway setup steps without `link`, plus a new `manual` step for what only a person can do at the provider's console; a `keys` step names the source's credential). Both are typed at `#pikku/screens`, read statically by both inspectors and carried into the screens meta and the host's `installedAddons`. A webhook source's `events` now record each event's schema (`eventSchemas`) in the generated meta.

New checks: a `wireTrigger` no source fires (PKU374), a source with no trigger (PKU375, a warning only), a wired trigger with no `triggers` entry (PKU376), a webhook source with no `triggerSources` entry (PKU377) and a `keys` step naming a secret that is neither a `defineSecret` nor the source's credential (PKU378); all but PKU375 fail under `--strict-meta`.
