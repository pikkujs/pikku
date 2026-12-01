---
type: overview
title: Decisions
description: Choices made about the test kit package
---

# Decisions

<!-- pikku:knowledge-index -->

- [`given` and `when` are sugar for each other; `then` is not](scenario-given-and-when-are-sugar-but-then-is-not.md) — The phase decides whether a step's bindings are alternatives or witnesses, so the same step function called as `when` and as `then` runs differently
- [A feature resolves its scenarios by object identity, never by name or shape](workflow-features-resolve-scenarios-by-object-identity.md) — An unregistered scenario comes back explicitly unresolved rather than silently running as something else
- [A quarantined scenario states its reason in code, not in a CI invocation](workflow-scenario-quarantine-reason-lives-in-code.md) — `skip` carries the why next to the scenario it applies to, and naming the scenario explicitly still runs it
- [The scenario browser surface is declared structurally and the test package never imports a driver](workflow-core-never-imports-a-browser-driver.md) — `@pikku/test` takes no browser dependency, so playwright augments the interface instead of being imported by it
- [Credential backends are checked by one conformance suite that proves per-user isolation](credential-backends-share-one-conformance-suite-for-per-user-isolation.md) — defineCredentialServiceTests asserts that one user's credential is invisible to another and that KEK rotation re-wraps stored values, for any backend that supplies a credential service
- [Scenario lifecycle hooks are a scenario-only affordance and never mask the failure they follow](workflow-scenario-hooks-are-a-scenario-only-affordance.md) — A durable workflow replays, so a callback that reruns each replay has no honest meaning there
- [Scenario prose is rendered out of typed calls, not parsed into them](workflow-scenario-prose-is-rendered-from-typed-calls-not-parsed-from-english.md) — A readable report with no regex step registry to maintain
- [Scenario step targets are string literals so the inspector can read them statically](workflow-scenario-step-targets-are-string-literals-for-the-inspector.md) — `step/given/when/then` mirror `do`'s RPC shape because the extractor reads a literal, not an imported symbol
- [Scenario steps default to no retries, and a whole poll is one durable step](workflow-scenario-assertions-never-retry-and-record-one-step.md) — Retrying a failed assertion is wrong for a test primitive; recording the poll as one step means replay returns the outcome, not the loop
- [The scenario runtime lives in the test package and reaches core only through published subpaths](the-scenario-runtime-lives-here-and-reaches-core-through-public-subpaths.md) — PikkuScenarioService, features, the run store and the coverage reader are here; core keeps the meta vocabulary and the seams, and a project that declares no scenario never needs this package installed
- [Test code lives outside core](test-code-lives-outside-core.md) — The conformance suites, the recording tracer, the OTLP decoders and the reference telemetry store are in @pikku/test, which core never names; core exposes the few internals they need on ./internal/test-kit

<!-- /pikku:knowledge-index -->
