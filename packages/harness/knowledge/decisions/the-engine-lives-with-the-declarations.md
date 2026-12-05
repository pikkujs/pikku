---
type: decision
title: The engine lives with the declarations
description: One package declares harnesses and runs them, with the runtime behind its own entry points
tags: [harness, engine, packaging]
---

# The engine lives with the declarations

An app whose product is building something runs harnesses at runtime, so the
engine is a public part of this package and not of one host.

- `@pikku/harness` stays free of dependencies. The engine and the Pi agent are
  behind `./engine` and `./pi`, and `@pikku/core` and `zod` are optional peers,
  so declaring a harness pulls in nothing.
- The tool runner, process locks, findings and redaction moved here from the
  changes CLI: gates and the engine share them, and a harness must not depend on
  the CLI.
- Nothing about one host is built in. Its gates, prompts, models, change text and
  work before the gates (`beforeGates`) are passed in. There is no default model:
  `resolveModel` is required.
