---
type: decision
title: An app's pikkuServices does not build an internal service (PKU726)
description: A CoreSingletonServices key the app's factory returns must be the host's value or a wrapper of it; six keys no runtime passes in dev are exempt, and addon factories are not checked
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
  `new TemplateEmailService({ delegate: existingServices.emailService })`);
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
chosen: Exempt config, logger, variables, secrets, schema and jwt.
rules-out:
  - Flagging every CoreSingletonServices key
because: No runtime passes variables, secrets, schema or jwt under `pikku dev`
  and `pikku serve`, and the Cloudflare entry passes no logger, so an app that
  only handed them on would start without them. Measured on this repository on
  2026-12-10: 57 of 58 app factories build logger, 54 build variables and
  secrets, 42 build schema. Dropping a key from the list needs a runtime that
  passes it first.
```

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
