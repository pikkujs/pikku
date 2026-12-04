---
type: decision
title: Harness declarations live outside core
description: Core never carries code or types that only exist for development-time checking
tags: [harness, core, packaging]
---

# Harness declarations live outside core

Core is what every deployed app runs, and most apps run no harness, so harness
declarations, types and function meta fields are in this package, and core
neither imports it nor names harnesses. An app that runs harnesses depends on
this package itself.

- The inspectors recognise the declarations by the name of the call, not by the
  package it is imported from, so moving them needed no inspector change.
- The gate fields the inspector adds to function meta (`harness`, `failOn`,
  `writes`) are typed here as `HarnessFunctionMeta`. They are read explicitly
  through that type rather than merged into core's meta type, so core's types do
  not change when this package is installed.
- AGPL-3.0-only, like the CLI and inspectors. The declarations were MIT while
  they were part of core; versions already published keep those terms.
