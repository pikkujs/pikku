---
type: decision
title: An app's pikkuServices does not build an internal service (PKU726)
description: A CoreSingletonServices key the app's factory returns must be the host's value or a wrapper of it; only jwt and messagingHost are exempt, and addon factories are not checked
tags: [inspector-go, inspector-rust, services, platform-services, diagnostics]
---

# An app's pikkuServices does not build an internal service (PKU726)

Decided 2026-12-10 (DEV-239). A service behind a `CoreSingletonServices` key
(`content`, `queueService`, `cache`, `workflowService`, …) is the platform's to
choose: it comes from a `pikkuPlatformServices` module the host passes. Before
this, an app could build `new S3Content(...)` in `pikkuServices` and the only
signal was a runtime warning when it shadowed a host service.

`CheckPlatformServices` (`internal/visit/check_platform_services.go`, mirrored
in `inspector-rust/src/visit/check_platform_services.rs`) runs after
`FinishServiceTypes`. It reads the key list off the base of the project's own
`SingletonServices` whose symbol is `CoreSingletonServices`, so the list is the
installed core's, not a copy. For each property of each object literal the
factory returns (and the literals spread into them), it traces the value:

- passes: `existingServices.<k>` (any access chain off the parameter), a name
  destructured from it, `undefined`/`null`, the `config` parameter, a local
  bound to any of those (every later assignment to a `let` too), and a call or
  `new` that takes the host's own service for the same key, directly or as a
  property of an object argument (`new TypedCacheService(existingServices.cache)`,
  `new WrappedEmailService({ delegate: existingServices.emailService })`);
- for `messaging` only, an object literal that spreads the host's own
  (`{ ...existingServices.messaging, ...registry }`);
- `a ?? b`, `a || b`, `c ? a : b` pass only when both sides do;
- anything else is built by the app: a constructor, an import, a module-level
  value, a wrapper around a different key's service.

```decision
chosen: Flag a fallback (`existingServices?.content ?? new S3Content()`) as an error, like a plain construction.
rules-out:
  - Accepting `?? new X()` as "takes the host's when there is one"
because: The fallback is the app choosing a backend, only for the hosts that
  did not choose one. That is the case the rule exists for: a deployed build
  silently running on whatever the app put in the fallback.
```

```decision
chosen: Exempt jwt, and no other service every runtime fills in.
rules-out:
  - Exempting config, logger, variables, secrets and schema (the first cut, 2026-12-10)
  - A default jwt with an invented or ephemeral signing key
because: The generated pikkuServices wrapper now builds logger, variables,
  secrets and (with @pikku/schema-cfworker or @pikku/schema-ajv resolvable)
  schema for any host that did not pass them (withCoreServiceDefaults in
  @pikku/core/internal/platform-services), and every entry calls the app's
  factory through that wrapper, so no runtime leaves them out. config is the
  factory's first parameter; returning that parameter passes, anything else
  under the key is reported with its own message. jwt's keys are the app's
  (which secrets, key ids, rotation); an invented key would sign tokens no
  other instance or restart accepts. A host that wants to own it returns jwt
  from a platform services module.
```

```decision
chosen: Exempt messagingHost, and let `messaging` extend the host's (2026-12-31).
rules-out:
  - Exempting messaging too
  - Letting any service be spread; most are classes, and a spread drops their methods
  - Moving an app's messages into a platform services module
because: docs/messaging.md had the app build both, so an app that followed it
  could not be published. messagingHost holds the app's message catalog and
  decides who may manage it, which no host can supply. The host's messaging
  carries `messaging.email`, and an app that returns only its registry loses it.
```

As with a wrapper, only the spread is checked: a literal can still replace
`email` beside it.

The first cut exempted all six because, measured on 2026-12-10, `pikku dev`
and `pikku serve` passed only a logger (and secrets with Vault), the Cloudflare
runtime path passed variables and secrets but no logger, and Next, the CLI
runner and the webhook sources entry passed nothing. The defaults were put in
the generated wrapper rather than in each entry because the wrapper is the one
place all of them, and a hand-written `start.ts`, go through.

```decision
chosen: Check pikkuServices only; pikkuAddonServices and pikkuAddonWireServices are exempt.
rules-out:
  - Holding an addon to the app's rule
because: An addon has no platform layer (docs/services.md): whatever internal
  service it needs it builds itself or forwards from the parent.
```

> [!WARNING]
> The check reads syntax and symbols, not types. A value returned through a
> helper function, or a returned object that is not a literal, is not traced:
> a helper's result counts as built, and a non-literal return is not read at
> all.
