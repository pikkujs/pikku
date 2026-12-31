---
type: decision
title: A trigger is worded on its wireTrigger, a webhook source's setup lives in definePlugin, and PKU374 to PKU378 check the wiring around them
description: A trigger's title and description are wiring data on wireTrigger; a webhook source's setup steps are definePlugin data; five finalize checks cover the triggers, the sources and the descriptions, and a webhook event's schema is recorded in the source's meta
tags: [inspector, studio, trigger, webhook]
---

# A trigger is worded on its wireTrigger, a webhook source's setup lives in definePlugin, and PKU374 to PKU378 check the wiring around them

Studio has to say what a trigger is and how a person connects a webhook source.

**Wording is on the wiring.** A trigger's `title` and `description` are plain
strings on its `wireTrigger` (`CoreTrigger.title`, `description`), and both
inspectors record them in the trigger meta next to the name. They are not in
`definePlugin`: an earlier shape put them there as message keys, keyed by the
trigger's name, which made every trigger a second place to edit and let a
`definePlugin` entry name a trigger that is no longer wired. Wording on the
wiring cannot drift from it. Translations of the wording are a separate
concern (derived-key overrides), not a reason to split it from the wiring.

**Setup is structure, so it stays in `definePlugin`.** `triggerSources` is keyed
by the webhook source's `name`: steps, which secret a `keys` step asks for, and
the provider's own UI names. It is read statically like `messaging`, and the
typed `#pikku/screens` keys it by the webhook sources the package wires.

**One step vocabulary.** A trigger source's `setup` reuses the messaging steps
(`keys`, `address`, `check`) and adds `manual`, a step only a person can do at
the provider's console, with the provider's own UI names in `values`. `link` is
refused for a webhook source (it has an address, not a QR code); messaging setups also support
`manual`. The shared reader uses each owner’s name and supported step kinds
when reporting an invalid declaration.

**The five checks** are finalize steps (`finalize/trigger_setup.go` and
`.rs`), because each needs the whole project and the manifests of every addon
wired with `ui: true`:

| Code   | What                                                                               | Strict   |
| ------ | ---------------------------------------------------------------------------------- | -------- |
| PKU374 | a `wireTrigger` no source fires                                                    | critical |
| PKU375 | a listener or webhook source with no trigger                                       | never    |
| PKU376 | a wired trigger with no `description`                                              | critical |
| PKU377 | a webhook source with no `triggerSources` entry in any definePlugin                | critical |
| PKU378 | a `keys` step naming a secret that is neither declared nor the source's credential | critical |

A trigger is fired by a `wireTriggerSource` of the same name, or by the webhook
source named before the colon of `<source>:<event>` (or a bare source name). A
source name may hold a colon (`acme:eu` fires `acme:eu:ping`), so the longest
source name that prefixes the trigger is the one it addresses, for PKU374,
PKU375 and the event check alike. PKU374 and PKU376 are not reported for a
`wireTrigger` in an addon, which the addon bans (PKU920) already refuse. A `title`
is not required, only the `description`; a name alone is a legible title, a
missing sentence is not. PKU375
is only a warning because a source in progress is ordinary; strictness is for
setups that leave Studio with nothing to show.

**Disabled.** `wireTrigger({ disabled: true })` is not wired and draws none of
the checks (it has no meta, so PKU376 never sees it), but it counts as listening for PKU375, so switching a trigger off
does not report its source as unused. Meta has no entry for it, so the visitor
records the names in `triggers.disabledTriggers`. `triggers.listenerSources`
holds every `wireTriggerSource` name, because `sourceMeta` leaves out a source
whose `func` is not a named function.

**Addons.** An addon's webhook sources are loaded into the project's meta under
its namespace, marked with `packageName`. Those are not reported by PKU375 or
PKU377: the addon ships the source and describes it. A trigger named under a
`wireAddon` namespace is not reported by PKU374, since the addon may ship the
source and this project cannot see it. For PKU376 the same two cases (a trigger
of an addon's webhook source, a trigger under an addon's namespace) are skipped:
the addon's published meta words them, and this project cannot see it. An
addon's `triggerSources` counts only when it is wired with `ui: true`, like
`messaging`. The project knows an addon's webhook source as the namespace (one
source) or `<namespace>-<source>` (several), so `triggerSources` is keyed by the
source's own name, matched against the namespaced one. Nothing is reported for a
`triggerSources` entry that names nothing wired: the typed `definePlugin`
refuses it in tsc.

**The secret of a keys step (PKU378).** A `keys` step in this app's own
definePlugin asks the person for a secret, so it names one the deployment
provisions: a `defineSecret` of the app (a provider's API key, say), checked as
PKU373 checks a messaging platform’s secrets, or the source's own signing credential
(`credential` on the source, `<name>WebhookSecret` by default, declared by
`verify`, not a `defineSecret`). Anything else is PKU378; the code keeps its
number though it now reads as "an unprovisioned secret". A source with no
`verify` has no credential, so only a declared secret passes. An addon's
definePlugin is not checked, as for PKU373: its secrets are its own. The typed
`StudioCredentialName` accepts the declared secret names as well as the
credentials.

**Event schemas.** `WebhookSourceMeta.events` stays the list of names the runtime
dispatches on. `eventSchemas` maps each event whose schema is an identifier to
a schema registered the way a function's `input` schema is
(`<Source><Event>Event`, in `schemaLookup`, so the JSON schema is generated). An
event whose schema is an inline call has none and draws a warning, not an
error, because existing apps write them inline. So is an identifier whose
schema vendor cannot be traced (a hand-written `~standard` object, an unknown
library, an `any`): core types `events` as `StandardSchemaV1`, so these are valid
and warn (PKU489) with no schema recorded. The `events` object must be a
literal (parentheses and casts around it are fine); a variable holding it
records names only. Two events can spell the same schema name (`bank` +
`payment.received`, `bank-payment` + `received`): the name is
`<Source><Event>Event`, and a taken one (a registered schema or a user type)
gets a short digest of the source and event, so nothing is overwritten.

**A listener source's output.** `pikkuTriggerFunc`'s `output` schema reaches the
function's meta like any function's, but only when the function is exported (no
function meta exists for one that is not), and the generated typed helper only
accepts a schema form with an `input` too. `wireTriggerSource`'s typed `func`
used to refuse a schema-form config; it now takes any schema.

**Codes.** PKU371 to PKU373 cover Studio declarations and messaging. PKU360 to PKU364 are retired.
