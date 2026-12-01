---
type: overview
title: Decisions
description: Choices made about the test kit package
---

# Decisions

<!-- pikku:knowledge-index -->

- [Credential backends are checked by one conformance suite that proves per-user isolation](credential-backends-share-one-conformance-suite-for-per-user-isolation.md) — defineCredentialServiceTests asserts that one user's credential is invisible to another and that KEK rotation re-wraps stored values, for any backend that supplies a credential service
- [Test code lives outside core](test-code-lives-outside-core.md) — The conformance suites, the recording tracer, the OTLP decoders and the reference telemetry store are in @pikku/test, which core never names; core exposes the few internals they need on ./internal/test-kit

<!-- /pikku:knowledge-index -->
