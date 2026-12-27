---
type: decision
title: Addon primitives keep domain config and system bindings
description: The shared inspector records typed addon declarations as data so discovery does not activate a system.
tags: [addons, codegen, inspector]
---

# Addon primitives keep domain config and system bindings

An addon author exports a named `definePrimitive` declaration targeting `defineSystem`. The shared inspector pass after a full Go or Rust inspection writes version 1 metadata through `pikku all`. `pikku dist` carries the JSON into the addon build. The native binaries alone do not produce this metadata.

The consumer resolves a named import through its installed package, public subpath and export. The reader retains the original kind and configuration alongside the projected system. A fixed workflow can coexist with an agent choice specific to the domain. The domain still has to resolve that choice under its own permissions when dispatching.

An addon and an app may both declare `src/index.ts` with a binding called `provenance`. File references include a package owner and distinguish locals from directly exported symbols. An import of another package records its module specifier and named export.

The schema is a named reference. TypeScript checks the config shape, and the factory calls the schema's synchronous parse method at runtime for validation. Projection copies the original bindings so a schema cannot silently substitute a different handler. Inspection never calls the schema, imports addon code or authorizes execution.

A system may have a `title` and a `description`, written for people who do not read the code. They are kept in the declaration and on the system's place in the world, so a tool can show an app's systems by name. A primitive takes them from its own fields through `map`, and a declaration may leave them out. They never affect order or reachability.

A fixed world lists direct systems and domain declarations in a literal array. Each member must already be exported in that module so the inspector can resolve it without executing application code. The order is for discovery. Dispatch, approval and durable execution remain the host's responsibility.

A composable group may depend on another addon or on input from a host. Only the application's `wireWorld` has enough information to check reachability. A group can ship independently. The final inspection checks the assembled graph using the same dependency rules as runtime activation. Framework services and ECS components are separate inputs. Inferring an ECS producer from an injected service would conceal an unsatisfied component dependency.
