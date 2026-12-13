---
type: decision
title: Triggers and webhook sources are described in definePlugin, and PKU374 to PKU378 check the wiring around them
description: Studio's words for a trigger and its webhook source's setup are definePlugin data, never runtime wiring; five finalize checks cover the triggers, the sources and the entries, and a webhook event's schema is recorded in the source's meta
tags: [inspector, studio, trigger, webhook]
---

# Triggers and webhook sources are described in definePlugin, and PKU374 to PKU378 check the wiring around them

Studio has to say what a trigger is and how a person connects a webhook source.
The words are data a package declares in `definePlugin`, `triggers` keyed by the
`wireTrigger` name and `triggerSources` keyed by the webhook source's `name`, so
`wireTrigger` and `wireTriggerWebhookSource` keep no copy that every runtime
would carry. Both are read statically like `gateways`, and the typed
`#pikku/screens` keys them by the names the package wires.

**One step vocabulary.** A trigger source's `setup` reuses the gateway steps
(`keys`, `address`, `check`) and adds `manual`, a step only a person can do at
the provider's console, with the provider's own UI names in `values`. `link` is
refused for a webhook source (it has an address, not a QR code); gateways take
`manual` too. The reader is one function with the owner's noun and kinds, so a
gateway's refusals keep their wording.

**The five checks** are finalize steps (`finalize/trigger_setup.go` and
`.rs`), because each needs the whole project and the manifests of every addon
wired with `ui: true`:

| Code   | What                                                                | Strict   |
| ------ | ------------------------------------------------------------------- | -------- |
| PKU374 | a `wireTrigger` no source fires                                     | critical |
| PKU375 | a listener or webhook source with no trigger                        | never    |
| PKU376 | a wired trigger with no `triggers` entry in any definePlugin        | critical |
| PKU377 | a webhook source with no `triggerSources` entry in any definePlugin | critical |
| PKU378 | a `keys` step naming a secret other than the source's credential    | critical |

A trigger is fired by a `wireTriggerSource` of the same name, or by the webhook
source named before the colon of `<source>:<event>` (or a bare source name). PKU375
is only a warning because a source in progress is ordinary; strictness is for
setups that leave Studio with nothing to show.

**Disabled.** `wireTrigger({ disabled: true })` is not wired and draws none of
the checks, but it counts as listening for PKU375, so switching a trigger off
does not report its source as unused. Meta has no entry for it, so the visitor
records the names in `triggers.disabledTriggers`. `triggers.listenerSources`
holds every `wireTriggerSource` name, because `sourceMeta` leaves out a source
whose `func` is not a named function.

**Addons.** An addon's webhook sources are loaded into the project's meta under
its namespace, marked with `packageName`. Those are not reported by PKU375 or
PKU377: the addon ships the source and describes it, and the app wires and
describes its own triggers. A trigger named under a `wireAddon` namespace is not
reported by PKU374, since the addon may ship the source and this project cannot
see it. An addon's `triggers` and `triggerSources` count only when it is wired
with `ui: true`, like `gateways`; its `triggerSources` key is the source's own
name, matched against the namespaced one the project knows. Nothing is
reported for a `triggers` or `triggerSources` entry that names nothing wired:
the typed `definePlugin` refuses it in tsc.

**The credential of a keys step (PKU378).** A webhook source's signing secret is
a credential (`credential` on the source, `<name>WebhookSecret` by default,
declared by `verify`), not a `defineSecret`, so the step is checked against the
source's meta, not against PKU373's secret list. A source with no `verify` has no
credential, and any `keys` step for it is PKU378.

**Event schemas.** `WebhookSourceMeta.events` stays the list of names the runtime
dispatches on. `eventSchemas` maps each event whose schema is an identifier to
a schema registered the way a function's `input` schema is
(`<Source><Event>Event`, in `schemaLookup`, so the JSON schema is generated). An
event whose schema is an inline call has none and draws a warning, not an
error, because existing apps write them inline. The `events` object must be a
literal; a variable holding it records names only.

**A listener source's output.** `pikkuTriggerFunc`'s `output` schema reaches the
function's meta like any function's, but only when the function is exported (no
function meta exists for one that is not), and the generated typed helper only
accepts a schema form with an `input` too. `wireTriggerSource`'s typed `func`
used to refuse a schema-form config; it now takes any schema.

**Codes.** PKU371 to PKU373 are the gateways'; PKU360 to PKU364 are retired.
